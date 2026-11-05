const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    Menu,
    nativeImage,
    net,
    protocol,
    Tray
} = require('electron');
const { createAppPaths, ensureAppPaths } = require('../lib/appPaths');
const { LibraryService } = require('../lib/libraryService');
const { buildSessionSnapshot, restoreSession, validateSession } = require('../lib/sessionCoordinator');
const { SessionStore } = require('../lib/sessionStore');
const { buildLoginItemSettings, mergeSettings } = require('../lib/startupSettings');
const { ThumbnailService } = require('../lib/thumbnailService');
const { ToolManager } = require('../lib/toolManager');
const { registerCoreIpc, registerDesktopIpc } = require('./ipcHandlers');

if (require('electron-squirrel-startup')) app.quit();

const basePaths = createAppPaths({
    appData: app.getPath('appData'),
    localAppData: process.env.LOCALAPPDATA || path.dirname(app.getPath('userData'))
});
ensureAppPaths(basePaths);
const settingsStore = new SessionStore(basePaths.settingsFile);
const savedSettings = settingsStore.load() || {};
let preferences = mergeSettings(savedSettings, {});
const appPaths = createAppPaths({
    appData: app.getPath('appData'),
    localAppData: process.env.LOCALAPPDATA || path.dirname(app.getPath('userData')),
    libraryRoot: preferences.libraryRoot || basePaths.libraryRoot
});
ensureAppPaths(appPaths);

const toolManager = new ToolManager({
    toolsDir: appPaths.toolsDir,
    downloadsDir: appPaths.downloadsDir
});
const toolPaths = toolManager.applyEnvironment();
const thumbnailService = new ThumbnailService({
    cacheDir: appPaths.thumbnailDir,
    ffmpegPath: toolPaths.ffmpeg
});
const library = new LibraryService({
    root: appPaths.libraryRoot,
    previewGenerator: (item) => thumbnailService.generate(item)
});
const sessionStore = new SessionStore(appPaths.sessionFile);
const { actions, startNetworkServer, shutdown } = require('../server');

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
let mainWindow = null;
let tray = null;
let quitting = false;
let shutdownStarted = false;
let statusTimer = null;
let lastSessionSavedAt = 0;
let currentLibraryId = null;

if (!hasSingleInstanceLock) app.quit();

function rendererRoot() {
    return path.resolve(__dirname, '../renderer');
}

function getPreferences() {
    return {
        launchAtSignIn: !!preferences.launchAtSignIn
    };
}

function savePreferences(patch) {
    preferences = mergeSettings(preferences, patch);
    settingsStore.save(preferences);
    return getPreferences();
}

function applyLaunchAtSignIn(enabled) {
    if (process.platform === 'win32' && !app.isPackaged) {
        throw new Error('Launch at sign-in is available in the installed CKast app.');
    }
    app.setLoginItemSettings(buildLoginItemSettings({
        enabled,
        execPath: process.execPath,
        platform: process.platform
    }));
}

function publicLibrarySnapshot() {
    const snapshot = library.getSnapshot();
    return {
        ...snapshot,
        items: snapshot.items.map((item) => ({
            id: item.id,
            title: item.title,
            relativePath: item.relativePath,
            duration: item.duration,
            width: item.width,
            height: item.height,
            audioCount: item.audioCount,
            subtitleCount: item.subtitleCount,
            externalSubtitles: item.externalSubtitles.map((subtitle) => ({
                fileName: subtitle.fileName,
                language: subtitle.language,
                filePath: subtitle.filePath
            })),
            hasPreview: !!item.previewPath,
            media: item.media
        }))
    };
}

function getResume() {
    const session = sessionStore.load();
    if (!validateSession(session)) return null;
    const libraryItem = library.getItem(session.libraryId);
    return {
        ...session,
        title: libraryItem ? libraryItem.title : path.basename(
            session.filePath,
            path.extname(session.filePath)
        ),
        available: true
    };
}

function installAppProtocol() {
    protocol.handle('ckast', (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'media') {
            const item = library.getItem(decodeURIComponent(url.pathname).replace(/^\/+/, ''));
            if (!item || !item.previewPath || !fs.existsSync(item.previewPath)) {
                return new Response('Not found', { status: 404 });
            }
            return net.fetch(pathToFileURL(item.previewPath).toString());
        }

        if (url.hostname !== 'app') return new Response('Not found', { status: 404 });
        const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
        const root = rendererRoot();
        const target = path.resolve(root, relativePath);
        if (target !== root && !target.startsWith(root + path.sep)) {
            return new Response('Not found', { status: 404 });
        }
        return net.fetch(pathToFileURL(target).toString());
    });
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1340,
        height: 860,
        minWidth: 1024,
        minHeight: 700,
        backgroundColor: '#f4efe6',
        title: 'CKast',
        show: false,
        titleBarStyle: 'hidden',
        titleBarOverlay: {
            color: '#f4efe6',
            symbolColor: '#1c1b19',
            height: 48
        },
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith('ckast://app/')) event.preventDefault();
    });
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.on('close', handleWindowClose);
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
    mainWindow.loadURL('ckast://app/index.html');
}

async function isCastingActive() {
    const status = await actions.getStatus();
    return !!(
        (status.player && status.player.loaded) ||
        (status.tvVideo && status.tvVideo.playbackAvailable) ||
        (status.mirrorSync && status.mirrorSync.captureRunning)
    );
}

function handleWindowClose(event) {
    if (quitting) return;
    event.preventDefault();
    isCastingActive().then(async (active) => {
        try { saveCurrentSession(await actions.getStatus()); } catch (_err) { }
        if (!active) {
            quitting = true;
            app.quit();
            return;
        }

        const result = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            title: 'CKast is still active',
            message: 'Playback or casting is still active.',
            detail: 'Choose whether to stop CKast, keep it running in the system tray, or return to the app.',
            buttons: ['Stop and Exit', 'Keep Running', 'Cancel'],
            defaultId: 2,
            cancelId: 2,
            noLink: true
        });

        if (result.response === 0) {
            quitting = true;
            try { await actions.stopPlayer(); } catch (_err) { }
            try { actions.stopMirror(); } catch (_err) { }
            app.quit();
        } else if (result.response === 1) {
            mainWindow.hide();
        }
    }).catch((err) => {
        dialog.showErrorBox('Unable to close CKast', err.message);
    });
}

function createTray() {
    tray = new Tray(nativeImage.createEmpty());
    tray.setToolTip('CKast');
    tray.setContextMenu(Menu.buildFromTemplate([
        {
            label: 'Open CKast',
            click: () => {
                if (!mainWindow) createWindow();
                else mainWindow.show();
            }
        },
        {
            label: 'Stop Playback',
            click: () => actions.stopPlayer().catch(() => {})
        },
        { type: 'separator' },
        {
            label: 'Quit',
            click: () => {
                quitting = true;
                app.quit();
            }
        }
    ]));
    tray.on('double-click', () => {
        if (mainWindow) mainWindow.show();
    });
}

function saveCurrentSession(status) {
    if (!status.player || !status.player.loaded || !status.player.filePath) return;
    const item = library.items.find((candidate) =>
        path.resolve(candidate.filePath).toLowerCase() ===
        path.resolve(status.player.filePath).toLowerCase()
    );
    if (item) currentLibraryId = item.id;
    sessionStore.save(buildSessionSnapshot({
        libraryId: currentLibraryId,
        filePath: status.player.filePath,
        status
    }));
}

function startStatusPublisher() {
    statusTimer = setInterval(async () => {
        try {
            const status = await actions.getStatus();
            if (Date.now() - lastSessionSavedAt >= 5000) {
                saveCurrentSession(status);
                lastSessionSavedAt = Date.now();
            }
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('app:status-changed', {
                    ...status,
                    currentLibraryId
                });
            }
        } catch (_err) { }
    }, 500);
}

const desktopServices = {
    getOverview: async () => ({
        setup: toolManager.getStatus(),
        library: publicLibrarySnapshot(),
        resume: getResume(),
        preferences: getPreferences()
    }),
    installTools: async () => {
        const result = await toolManager.ensureInstalled();
        await library.scan();
        library.startWatching();
        return result;
    },
    getLibrary: () => publicLibrarySnapshot(),
    scanLibrary: async () => {
        if (!toolManager.getStatus().ready) {
            throw new Error('Finish CKast setup before scanning your library.');
        }
        await library.scan();
        return publicLibrarySnapshot();
    },
    chooseTvSubtitle: async () => {
        const result = await dialog.showOpenDialog(mainWindow, {
            title: 'Send SRT subtitles to the current TV movie',
            properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }]
        });
        if (result.canceled || !result.filePaths[0]) return { canceled: true };
        return actions.sendTvSubtitle(result.filePaths[0]);
    },
    chooseLibraryRoot: async () => {
        const result = await dialog.showOpenDialog(mainWindow, {
            title: 'Choose your CKast movie folder',
            defaultPath: library.root,
            properties: ['openDirectory', 'createDirectory']
        });
        if (result.canceled || !result.filePaths[0]) return publicLibrarySnapshot();
        library.setRoot(result.filePaths[0]);
        savePreferences({ libraryRoot: result.filePaths[0] });
        if (toolManager.getStatus().ready) {
            await library.scan();
            library.startWatching();
        }
        return publicLibrarySnapshot();
    },
    openLibraryItem: async (id) => {
        const item = library.getItem(id);
        if (!item) throw new Error('That movie is no longer in your CKast library.');
        currentLibraryId = item.id;
        return actions.openMedia({ filePath: item.filePath });
    },
    setLaunchAtSignIn: async (enabled) => {
        const launchAtSignIn = !!enabled;
        applyLaunchAtSignIn(launchAtSignIn);
        return savePreferences({ launchAtSignIn });
    },
    getResume,
    restoreResume: async () => {
        const session = sessionStore.load();
        if (!validateSession(session)) throw new Error('There is no available session to resume.');
        currentLibraryId = session.libraryId || null;
        return restoreSession(session, actions);
    }
};

toolManager.on('status', (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('setup:status-changed', status);
    }
});
library.on('changed', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('library:changed', publicLibrarySnapshot());
    }
});

app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
});

app.whenReady().then(async () => {
    if (app.isPackaged) {
        app.setLoginItemSettings(buildLoginItemSettings({
            enabled: preferences.launchAtSignIn,
            execPath: process.execPath,
            platform: process.platform
        }));
    }
    installAppProtocol();
    registerCoreIpc(ipcMain, actions);
    registerDesktopIpc(ipcMain, desktopServices);
    try {
        await startNetworkServer();
    } catch (err) {
        dialog.showErrorBox(
            'CKast could not start',
            'Port 8080 is unavailable. Close the other application using it, then reopen CKast.\n\n' + err.message
        );
        app.quit();
        return;
    }
    createTray();
    createWindow();
    startStatusPublisher();
    if (toolManager.getStatus().ready) {
        library.scan().then(() => library.startWatching()).catch(() => {});
    }
});

app.on('window-all-closed', () => {
    if (quitting) app.quit();
});

app.on('before-quit', () => {
    quitting = true;
    if (statusTimer) clearInterval(statusTimer);
    library.stopWatching();
});

app.on('will-quit', (event) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    event.preventDefault();
    shutdown('electron_quit').finally(() => app.exit(0));
});
