'use strict';
// Launch at sign-in on Linux: Electron's login-item setting only works on
// Windows and macOS, so desktops that follow the XDG autostart spec (GNOME,
// KDE, Xfce) get a ckast.desktop file in ~/.config/autostart instead.
// CKast never creates it unless the user turns the setting on.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FILE_NAME = 'ckast.desktop';

function autostartFile({ env = process.env, homedir = os.homedir() } = {}) {
    const configHome = env.XDG_CONFIG_HOME || path.join(homedir, '.config');
    return path.join(configHome, 'autostart', FILE_NAME);
}

// Exec arguments per the Desktop Entry spec: quote anything unusual and
// escape the characters that stay special inside quotes.
function quoteExecArgument(argument) {
    const text = String(argument);
    if (/^[A-Za-z0-9_\-./:=+,@]+$/.test(text)) return text;
    return '"' + text.replace(/[\\"`$]/g, (char) => '\\' + char) + '"';
}

function desktopEntry({ execPath, args = [] }) {
    const exec = [execPath, ...args].map(quoteExecArgument).join(' ').replace(/%/g, '%%');
    return [
        '[Desktop Entry]',
        'Type=Application',
        'Name=CKast',
        'Comment=Laptop sound for the movie on your TV',
        'Exec=' + exec,
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        ''
    ].join('\n');
}

function setLinuxAutostart(enabled, { execPath, args = [], env, homedir, fileSystem = fs } = {}) {
    const file = autostartFile({ env, homedir });
    if (enabled) {
        fileSystem.mkdirSync(path.dirname(file), { recursive: true });
        fileSystem.writeFileSync(file, desktopEntry({ execPath, args }), 'utf8');
    } else {
        try { fileSystem.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    return file;
}

function isLinuxAutostartEnabled({ env, homedir, fileSystem = fs } = {}) {
    return fileSystem.existsSync(autostartFile({ env, homedir }));
}

module.exports = { autostartFile, desktopEntry, quoteExecArgument, setLinuxAutostart, isLinuxAutostartEnabled };
