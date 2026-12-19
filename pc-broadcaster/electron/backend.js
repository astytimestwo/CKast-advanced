'use strict';
// The real CKast behind the desktop window: the TV service on port 8080,
// MPV, the movie folder, the playback tools and the preferences.

const fs = require('fs');
const path = require('path');
const { createAppPaths, ensureAppPaths } = require('../lib/appPaths');
const { LibraryService } = require('../lib/libraryService');
const { SessionStore } = require('../lib/sessionStore');
const { buildLoginItemSettings, mergeSettings } = require('../lib/startupSettings');
const { ThumbnailService } = require('../lib/thumbnailService');
const { checkSystemTools, managedToolsStatus } = require('../lib/systemTools');
const { lanAddresses } = require('../lib/networkAddresses');
const { setLinuxAutostart } = require('../lib/linuxAutostart');
const { publicLibrary, publicLibraryItem, findLibraryMovie } = require('../lib/libraryView');
const { resolveMaxMbps } = require('../lib/laptopLibrary');
const {
    chooseLibraryRoot, createSerialQueue, desktopPathOptions, pickPlayer, probePortOwner, usesManagedTools
} = require('../lib/desktopPlatform');

const MAX_COPY_LENGTH = 4000;

function finiteNumber(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(label + ' must be a number.');
    return number;
}

function createBackend({ app, dialog, shell, clipboard, getWindow, platform = process.platform, env = process.env }) {
    const listeners = { status: new Set(), library: new Set(), tools: new Set() };
    const emit = (event) => listeners[event].forEach((listener) => { try { listener(); } catch (_) { /* window gone */ } });

    const pathOptions = desktopPathOptions({ platform, getPath: (name) => app.getPath(name), env });
    const basePaths = ensureAppPaths(createAppPaths(pathOptions));
    const settingsStore = new SessionStore(basePaths.settingsFile);
    let preferences = mergeSettings(settingsStore.load() || {}, {});
    const usingDefaultFolder = !preferences.movieFolder && !env.CKAST_MEDIA_DIR && !env.CKAST_LIBRARY_DIR;
    const libraryRoot = chooseLibraryRoot(preferences, env, basePaths.libraryRoot);
    const appPaths = ensureAppPaths(createAppPaths({ ...pathOptions, libraryRoot }));
    // start-advanced.sh creates the default folder too; a chosen folder that
    // is missing (an unplugged drive) is left alone.
    if (usingDefaultFolder) { try { fs.mkdirSync(libraryRoot, { recursive: true }); } catch (_) { /* shown as a library error */ } }
    // server.js reads its movie folder when it loads.
    env.CKAST_MEDIA_DIR = libraryRoot;

    // Windows: CKast's own checked copies. Elsewhere: the system's, untouched.
    const toolManager = usesManagedTools(platform)
        ? new (require('../lib/toolManager').ToolManager)({ toolsDir: appPaths.toolsDir, downloadsDir: appPaths.downloadsDir })
        : null;
    if (toolManager) toolManager.applyEnvironment();
    let systemTools = toolManager ? null : checkSystemTools({ env, platform });
    const toolsStatus = () => (toolManager ? managedToolsStatus(toolManager.getStatus()) : systemTools);
    const hasTool = (id) => toolsStatus().items.some((item) => item.id === id && item.found);

    const thumbnailService = new ThumbnailService({
        cacheDir: appPaths.thumbnailDir,
        ffmpegPath: toolManager ? toolManager.getPaths().ffmpeg : (env.FFMPEG_PATH || 'ffmpeg')
    });
    const library = new LibraryService({
        root: libraryRoot,
        // Without FFmpeg a movie simply has no thumbnail; that is not an error.
        previewGenerator: (item) => (hasTool('ffmpeg') ? thumbnailService.generate(item) : null)
    });

    const { actions, startNetworkServer, shutdown } = require('../server');
    const maxMbps = resolveMaxMbps({}, env);
    const port = Number(env.PORT) || 8080;
    const service = { state: 'starting', port, busyBy: null, error: null };

    const artworkUrl = (item) => 'ckast://media/' + encodeURIComponent(item.id) + '?v=' + Math.round(item.modifiedAt || 0);
    const libraryView = () => publicLibrary(library.getSnapshot(), { maxMbps, artworkUrl });

    function getPreferences() {
        return { launchAtSignIn: !!preferences.launchAtSignIn, libraryRoot: library.root };
    }

    function savePreferences(patch) {
        preferences = mergeSettings(preferences, patch);
        settingsStore.save(preferences);
        return getPreferences();
    }

    function applyLaunchAtSignIn(enabled) {
        if (platform === 'linux') {
            // Unpackaged (npm start), Electron needs the app folder as its argument.
            setLinuxAutostart(enabled, { execPath: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()], env });
            return;
        }
        if (platform === 'win32' && !app.isPackaged) {
            throw new Error('Launch at sign-in works in the installed CKast app.');
        }
        app.setLoginItemSettings(buildLoginItemSettings({ enabled, execPath: process.execPath, platform }));
    }

    async function startService() {
        if (service.state === 'running') return { ...service };
        Object.assign(service, { state: 'starting', busyBy: null, error: null });
        emit('status');
        try {
            await startNetworkServer();
            Object.assign(service, { state: 'running' });
        } catch (err) {
            if (err && err.code === 'EADDRINUSE') {
                Object.assign(service, { state: 'port-busy', busyBy: await probePortOwner(port) });
            } else {
                Object.assign(service, { state: 'failed', error: (err && err.message) || String(err) });
            }
        }
        emit('status');
        return { ...service };
    }

    function scanAndWatch() {
        if (!hasTool('ffprobe')) return Promise.resolve(libraryView());
        return library.scan().then(() => { library.startWatching(); return libraryView(); });
    }

    let addresses = { at: 0, list: [] };
    function networkAddresses() {
        if (Date.now() - addresses.at > 5000) addresses = { at: Date.now(), list: lanAddresses() };
        return addresses.list;
    }

    async function getStatus() {
        const raw = await actions.getStatus();
        const tv = raw.syncLink;
        const movieItem = findLibraryMovie(library.items, {
            playerFile: raw.player && raw.player.filePath ? raw.player.filePath : '',
            tvFile: tv.movie ? tv.movie.file : ''
        });
        return {
            at: Date.now(),
            service: { ...service },
            network: { port, addresses: networkAddresses() },
            tv,
            libraryMovie: movieItem ? publicLibraryItem(movieItem, { maxMbps, artworkUrl }) : null,
            player: pickPlayer(raw.player),
            subtitles: raw.tvSubtitles,
            speedTest: raw.speedTest,
            mirror: {
                supported: platform === 'win32',
                running: !!(raw.mirrorSync && raw.mirrorSync.captureRunning),
                targetSeconds: raw.fixedLatency ? raw.fixedLatency.targetSeconds : 2.5
            },
            mediaRoot: raw.mediaRoot
        };
    }

    async function getState() {
        return {
            meta: { platform, version: app.getVersion(), demo: null, port, maxMbps },
            status: await getStatus(),
            library: libraryView(),
            tools: toolsStatus(),
            preferences: getPreferences()
        };
    }

    // Lip-sync changes run one after another (see createSerialQueue).
    const inOrder = createSerialQueue();

    const services = {
        getState,
        retryService: () => startService(),
        stopPlayer: async () => { await actions.stopPlayer(); return true; },
        setAudioTrack: async (audioTrackId) => {
            const id = Number(audioTrackId);
            if (!Number.isInteger(id) || id < 1) throw new Error('Choose one of the movie’s audio tracks.');
            return pickPlayer((await actions.setAudioTrack({ audioTrackId: id })).player);
        },
        setAudioDelay: async (delaySeconds) => {
            const seconds = finiteNumber(delaySeconds, 'Lip sync');
            return inOrder(async () => pickPlayer((await actions.setAudioDelay({ delaySeconds: seconds })).player));
        },
        nudgeAudioDelay: async (deltaSeconds) => {
            const delta = finiteNumber(deltaSeconds, 'Lip sync step');
            if (Math.abs(delta) > 1) throw new Error('Lip sync moves at most one second at a time.');
            return inOrder(async () => pickPlayer((await actions.nudgeAudioDelay({ deltaSeconds: delta })).player));
        },
        chooseAndSendSubtitle: async () => {
            const result = await dialog.showOpenDialog(getWindow(), {
                title: 'Send subtitles to the movie on the TV',
                defaultPath: library.root,
                properties: ['openFile'],
                filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }]
            });
            if (result.canceled || !result.filePaths[0]) return { canceled: true };
            return actions.sendTvSubtitle(result.filePaths[0]);
        },
        setSubtitleDelay: (delaySeconds) => actions.setTvSubtitleDelay({ delaySeconds: finiteNumber(delaySeconds, 'Subtitle delay') }),
        scanLibrary: async () => {
            if (!hasTool('ffprobe')) throw new Error('CKast needs FFprobe to read your movies. See Settings → Playback tools.');
            await library.scan();
            library.startWatching();
            return libraryView();
        },
        chooseLibraryRoot: async () => {
            const result = await dialog.showOpenDialog(getWindow(), {
                title: 'Choose your movie folder',
                defaultPath: library.root,
                properties: ['openDirectory', 'createDirectory']
            });
            if (result.canceled || !result.filePaths[0]) return libraryView();
            const folder = path.resolve(result.filePaths[0]);
            library.setRoot(folder);
            actions.setMediaRoot(folder);
            savePreferences({ movieFolder: folder });
            emit('library');
            scanAndWatch().catch(() => emit('library'));
            return libraryView();
        },
        openLibraryRoot: async () => {
            const error = await shell.openPath(library.root);
            if (error) throw new Error(error);
            return true;
        },
        revealLibraryItem: async (id) => {
            const item = library.getItem(String(id || ''));
            if (!item) throw new Error('That movie is no longer in your movie folder.');
            shell.showItemInFolder(item.filePath);
            return true;
        },
        setLaunchAtSignIn: async (enabled) => {
            const launchAtSignIn = enabled === true;
            applyLaunchAtSignIn(launchAtSignIn);
            return savePreferences({ launchAtSignIn });
        },
        checkTools: async () => {
            if (!toolManager) systemTools = checkSystemTools({ env, platform });
            emit('tools');
            if (hasTool('ffprobe') && !library.items.length && !library.scanning) scanAndWatch().catch(() => {});
            return toolsStatus();
        },
        installTools: async () => {
            if (!toolManager) throw new Error('CKast uses the MPV and FFmpeg installed on this computer.');
            await toolManager.ensureInstalled();
            scanAndWatch().catch(() => {});
            return toolsStatus();
        },
        startMirror: async () => actions.startMirror(),
        stopMirror: async () => actions.stopMirror(),
        setMirrorLatency: async (targetSeconds) => ({
            fixedLatency: actions.applyFixedLatencyOptions({ enabled: true, targetSeconds: finiteNumber(targetSeconds, 'Latency') })
        }),
        copyText: async (text) => {
            if (typeof text !== 'string' || !text || text.length > MAX_COPY_LENGTH) throw new Error('Nothing to copy.');
            clipboard.writeText(text);
            return true;
        }
    };

    library.on('changed', () => emit('library'));
    if (toolManager) toolManager.on('status', () => emit('tools'));

    return {
        services,
        getState,
        getStatus,
        getLibrary: libraryView,
        getTools: toolsStatus,
        on(event, listener) { listeners[event].add(listener); return () => listeners[event].delete(listener); },
        async start() {
            // Launch at sign-in follows the saved choice, which is off unless
            // the user turned it on.
            try {
                if (platform === 'linux') applyLaunchAtSignIn(!!preferences.launchAtSignIn);
                else if (app.isPackaged) applyLaunchAtSignIn(!!preferences.launchAtSignIn);
            } catch (_) { /* shown when the user changes the setting */ }
            await startService();
            scanAndWatch().catch(() => emit('library'));
        },
        async isPlaybackActive() {
            const status = await actions.getStatus();
            return !!((status.player && status.player.loaded) || (status.mirrorSync && status.mirrorSync.captureRunning));
        },
        async stopEverything() {
            try { await actions.stopPlayer(); } catch (_) { /* already stopped */ }
            try { actions.stopMirror(); } catch (_) { /* not mirroring */ }
        },
        async shutdown(reason) {
            library.stopWatching();
            await shutdown(reason);
        },
        artworkPath(id) {
            const item = library.getItem(id);
            return item && item.previewPath && fs.existsSync(item.previewPath) ? item.previewPath : null;
        }
    };
}

module.exports = { createBackend };
