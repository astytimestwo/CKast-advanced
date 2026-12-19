'use strict';
// The CKast desktop window. The real service lives in backend.js; with
// CKAST_DEMO set, demoBackend.js feeds the same window made-up states.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    app,
    BrowserWindow,
    clipboard,
    dialog,
    ipcMain,
    Menu,
    nativeImage,
    nativeTheme,
    protocol,
    shell,
    Tray
} = require('electron');
const { registerDesktopIpc } = require('./ipcHandlers');
const { createAppProtocolHandler } = require('./appProtocol');
const { demoScenario } = require('../lib/desktopPlatform');
const { createAppPaths } = require('../lib/appPaths');

if (require('electron-squirrel-startup')) app.quit();

// CKAST_DEMO=<scenario> npm start, or npm run demo (passes --demo).
const demoFlag = process.argv.find((arg) => arg === '--demo' || arg.startsWith('--demo='));
const DEMO = demoScenario(process.env.CKAST_DEMO || (demoFlag ? demoFlag.split('=')[1] || '1' : ''));
const STATUS_INTERVAL_MS = 500;
// Dark from the first frame: the window opens in a dark room.
const WINDOW_COLORS = { background: '#121110', symbols: '#b9b1a5' };
const ASSETS = path.join(__dirname, 'assets');

// Demo mode never touches the real Electron profile. On Linux, Chromium's
// own caches go with CKast's in ~/.cache/CKast rather than under ~/.config.
if (DEMO) {
    app.setPath('userData', path.join(os.tmpdir(), 'ckast-demo-profile'));
} else if (process.platform === 'linux') {
    try {
        const sessionData = path.join(createAppPaths({ platform: 'linux' }).runtimeDir, 'electron');
        fs.mkdirSync(sessionData, { recursive: true }); // setPath refuses a folder that does not exist
        app.setPath('sessionData', sessionData);
    } catch (_err) {
        // Electron's default (under ~/.config) still works.
    }
}

protocol.registerSchemesAsPrivileged([
    {
        scheme: 'ckast',
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: false
        }
    }
]);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
let backend = null;
let mainWindow = null;
let tray = null;
let quitting = false;
let shutdownStarted = false;
let statusTimer = null;
let publishing = false;

if (!hasSingleInstanceLock) app.quit();

function rendererRoot() {
    return path.resolve(__dirname, '../renderer');
}

function sendToWindow(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// While the window is hidden or minimized nothing is polled: the laptop is
// busy playing the movie's sound.
function windowIsShowing() {
    return !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
}

async function publishStatus() {
    if (publishing || !backend || !windowIsShowing()) return;
    publishing = true;
    try {
        sendToWindow('app:status', await backend.getStatus());
    } catch (_err) {
        // The next tick tries again.
    } finally {
        publishing = false;
    }
}

function showWindow() {
    if (!mainWindow) {
        createWindow();
        return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1340,
        height: 860,
        minWidth: 1024,
        minHeight: 700,
        backgroundColor: WINDOW_COLORS.background,
        title: DEMO ? 'CKast (demo)' : 'CKast',
        icon: process.platform === 'win32' ? undefined : path.join(ASSETS, 'icon.png'),
        show: false,
        titleBarStyle: 'hidden',
        titleBarOverlay: {
            color: WINDOW_COLORS.background,
            symbolColor: WINDOW_COLORS.symbols,
            height: 40
        },
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: false
        }
    });

    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith('ckast://app/')) event.preventDefault();
    });
    mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.on('close', handleWindowClose);
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
    for (const event of ['show', 'restore', 'focus']) mainWindow.on(event, () => publishStatus());
    mainWindow.loadURL('ckast://app/index.html');
}

function handleWindowClose(event) {
    if (quitting) return;
    event.preventDefault();
    backend.isPlaybackActive().then(async (active) => {
        if (!active) {
            quitting = true;
            app.quit();
            return;
        }

        const result = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            title: 'A movie is playing',
            message: 'CKast is playing the movie’s sound on this laptop.',
            detail: 'Stop and Quit ends the laptop sound. Keep Running closes only the window; open CKast again to bring it back.',
            buttons: ['Stop and Quit', 'Keep Running', 'Cancel'],
            defaultId: 2,
            cancelId: 2,
            noLink: true
        });

        if (result.response === 0) {
            quitting = true;
            await backend.stopEverything();
            app.quit();
        } else if (result.response === 1) {
            mainWindow.hide();
        }
    }).catch((err) => {
        dialog.showErrorBox('Unable to close CKast', err.message);
    });
}

function createTray() {
    const image = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
    tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
    tray.setToolTip(DEMO ? 'CKast (demo)' : 'CKast');
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open CKast', click: showWindow },
        { label: 'Stop Laptop Sound', click: () => backend.services.stopPlayer().catch(() => {}) },
        { type: 'separator' },
        {
            label: 'Quit',
            click: () => {
                quitting = true;
                app.quit();
            }
        }
    ]));
    tray.on('double-click', showWindow);
}

async function createBackendForMode() {
    if (DEMO) {
        const { createDemoBackend } = require('./demoBackend');
        return createDemoBackend({ scenario: DEMO, platform: process.platform });
    }
    const { createBackend } = require('./backend');
    return createBackend({ app, dialog, shell, clipboard, getWindow: () => mainWindow });
}

app.on('second-instance', () => {
    if (mainWindow) showWindow();
});

if (hasSingleInstanceLock) {
    app.whenReady().then(async () => {
        nativeTheme.themeSource = 'dark';
        backend = await createBackendForMode();
        protocol.handle('ckast', createAppProtocolHandler({
            rendererRoot: rendererRoot(),
            artworkPath: (id) => backend.artworkPath(id)
        }));
        registerDesktopIpc(ipcMain, backend.services);
        backend.on('status', () => publishStatus());
        backend.on('library', () => sendToWindow('library:changed', backend.getLibrary()));
        backend.on('tools', () => sendToWindow('tools:changed', backend.getTools()));
        createTray();
        createWindow();
        statusTimer = setInterval(publishStatus, STATUS_INTERVAL_MS);
        await backend.start();
        if (DEMO && process.env.CKAST_DEMO_CAPTURE) {
            require('./demoCapture').captureDemo({ app, getWindow: () => mainWindow, backend, outputDir: process.env.CKAST_DEMO_CAPTURE })
                .then(() => { quitting = true; app.quit(); })
                .catch((err) => { console.error('[demo capture]', err); app.exit(1); });
        }
    }).catch((err) => {
        // Nothing else can be shown if CKast could not even set itself up.
        dialog.showErrorBox('CKast could not start', (err && err.message) || String(err));
        app.exit(1);
    });
}

app.on('window-all-closed', () => {
    if (quitting) app.quit();
});

app.on('before-quit', () => {
    quitting = true;
    if (statusTimer) clearInterval(statusTimer);
});

app.on('will-quit', (event) => {
    if (shutdownStarted || !backend) return;
    shutdownStarted = true;
    event.preventDefault();
    backend.shutdown('electron_quit').catch(() => {}).finally(() => app.exit(0));
});
