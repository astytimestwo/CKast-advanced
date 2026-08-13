const fs = require('fs');
const path = require('path');

const DEFAULT_LIBRARY_ROOT = 'D:\\ckast_d';

function createAppPaths(options = {}) {
    const appData = options.appData || process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
    const localAppData = options.localAppData || process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
    const pathApi = /^[A-Za-z]:[\\/]/.test(appData) ? path.win32 : path;
    const settingsDir = pathApi.join(appData, 'CKast');
    const runtimeDir = pathApi.join(localAppData, 'CKast');

    return {
        libraryRoot: options.libraryRoot || process.env.CKAST_LIBRARY_DIR || DEFAULT_LIBRARY_ROOT,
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
