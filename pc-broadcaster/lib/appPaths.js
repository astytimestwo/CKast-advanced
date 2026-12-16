const fs = require('fs');
const os = require('os');
const path = require('path');

function defaultLibraryRoot(platform = process.platform) {
    return platform === 'win32' ? 'D:\\ckast_d' : path.join(os.homedir(), 'Videos', 'CKast');
}

const DEFAULT_LIBRARY_ROOT = defaultLibraryRoot();

// Settings live in the per-user config folder, everything that can be rebuilt
// (tools, thumbnails, extracted subtitles) in the per-user cache folder.
function defaultAppDirs(platform) {
    if (platform === 'win32') {
        const profile = process.env.USERPROFILE || '';
        return {
            appData: process.env.APPDATA || path.join(profile, 'AppData', 'Roaming'),
            localAppData: process.env.LOCALAPPDATA || path.join(profile, 'AppData', 'Local')
        };
    }
    return {
        appData: process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
        localAppData: process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache')
    };
}

function createAppPaths(options = {}) {
    const platform = options.platform || process.platform;
    const defaults = defaultAppDirs(platform);
    const appData = options.appData || defaults.appData;
    const localAppData = options.localAppData || defaults.localAppData;
    const pathApi = /^[A-Za-z]:[\\/]/.test(appData) ? path.win32 : path;
    const settingsDir = pathApi.join(appData, 'CKast');
    const runtimeDir = pathApi.join(localAppData, 'CKast');

    return {
        libraryRoot: options.libraryRoot || process.env.CKAST_LIBRARY_DIR || defaultLibraryRoot(platform),
        settingsDir,
        runtimeDir,
        sessionFile: pathApi.join(settingsDir, 'last-session.json'),
        settingsFile: pathApi.join(settingsDir, 'settings.json'),
        thumbnailDir: pathApi.join(runtimeDir, 'thumbnails'),
        toolsDir: pathApi.join(runtimeDir, 'tools'),
        downloadsDir: pathApi.join(runtimeDir, 'downloads'),
        logsDir: pathApi.join(runtimeDir, 'logs')
    };
}

function ensureAppPaths(paths) {
    for (const directory of [
        paths.settingsDir,
        paths.runtimeDir,
        paths.thumbnailDir,
        paths.toolsDir,
        paths.downloadsDir,
        paths.logsDir
    ]) {
        fs.mkdirSync(directory, { recursive: true });
    }
    return paths;
}

module.exports = {
    DEFAULT_LIBRARY_ROOT,
    createAppPaths,
    ensureAppPaths
};
