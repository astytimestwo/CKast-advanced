const path = require('path');

function buildLoginItemSettings({ enabled, execPath, platform = process.platform }) {
    const openAtLogin = !!enabled;
    if (platform !== 'win32') {
        return {
            openAtLogin,
            path: execPath
        };
    }

    const windowsPath = path.win32;
    return {
        openAtLogin,
        path: windowsPath.resolve(windowsPath.dirname(execPath), '..', 'Update.exe'),
        args: ['--processStart', windowsPath.basename(execPath)]
    };
}

function mergeSettings(current, patch) {
    return {
        ...(current || {}),
        ...(patch || {}),
        schemaVersion: 1
    };
}

module.exports = {
    buildLoginItemSettings,
    mergeSettings
};
