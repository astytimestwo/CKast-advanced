'use strict';
// MPV, FFmpeg and FFprobe outside Windows come from the system: the ones on
// PATH, or the files named by MPV_PATH, FFMPEG_PATH and FFPROBE_PATH. This
// only looks for them; it never downloads or changes anything.

const fs = require('node:fs');
const path = require('node:path');

const TOOLS = [
    { id: 'mpv', label: 'MPV', env: 'MPV_PATH', purpose: 'Plays the movie’s sound on this laptop' },
    { id: 'ffmpeg', label: 'FFmpeg', env: 'FFMPEG_PATH', purpose: 'Reads subtitles inside movies and makes thumbnails' },
    { id: 'ffprobe', label: 'FFprobe', env: 'FFPROBE_PATH', purpose: 'Reads each movie’s runtime, tracks and size' }
];

function isExecutableFile(file) {
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile()) return false;
        if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return true;
    } catch (_) {
        return false;
    }
}

function findOnPath(command, { env = process.env, platform = process.platform, isExecutable = isExecutableFile } = {}) {
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    const directories = String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
    const names = platform === 'win32' ? [command + '.exe', command] : [command];
    for (const directory of directories) {
        for (const name of names) {
            const candidate = pathApi.join(directory, name);
            if (isExecutable(candidate)) return candidate;
        }
    }
    return null;
}

// The install command for the distribution in /etc/os-release. Ubuntu first:
// that is what CKast runs on.
function linuxInstallHint(osRelease = '') {
    const fields = {};
    for (const line of String(osRelease).split('\n')) {
        const match = /^([A-Z_]+)=("?)(.*)\2$/.exec(line.trim());
        if (match) fields[match[1]] = match[3];
    }
    const family = [fields.ID, ...(fields.ID_LIKE || '').split(/\s+/)].filter(Boolean).map((id) => id.toLowerCase());
    const name = fields.NAME || 'Linux';
    if (family.some((id) => ['fedora', 'rhel', 'centos'].includes(id))) {
        return { distro: name, command: 'sudo dnf install mpv ffmpeg', note: 'On Fedora, FFmpeg comes from the RPM Fusion repository.' };
    }
    if (family.some((id) => ['arch', 'manjaro', 'endeavouros'].includes(id))) {
        return { distro: name, command: 'sudo pacman -S mpv ffmpeg', note: '' };
    }
    if (family.includes('opensuse') || family.includes('suse')) {
        return { distro: name, command: 'sudo zypper install mpv ffmpeg', note: '' };
    }
    if (family.includes('alpine')) {
        return { distro: name, command: 'sudo apk add mpv ffmpeg', note: '' };
    }
    return { distro: fields.NAME ? name : 'Ubuntu', command: 'sudo apt install mpv ffmpeg', note: 'FFprobe comes with FFmpeg.' };
}

function readOsRelease() {
    for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
        try { return fs.readFileSync(file, 'utf8'); } catch (_) { /* try the next one */ }
    }
    return '';
}

function checkSystemTools({
    env = process.env,
    platform = process.platform,
    isExecutable = isExecutableFile,
    osRelease = null
} = {}) {
    const items = TOOLS.map((tool) => {
        let found = null;
        let source = 'PATH';
        if (env[tool.env]) {
            source = tool.env;
            found = isExecutable(env[tool.env]) ? env[tool.env] : null;
        } else if (tool.id === 'ffprobe' && env.FFMPEG_PATH) {
            // mediaProbe looks next to FFMPEG_PATH first.
            const pathApi = platform === 'win32' ? path.win32 : path.posix;
            const sibling = pathApi.join(pathApi.dirname(env.FFMPEG_PATH), platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
            if (isExecutable(sibling)) { found = sibling; source = 'FFMPEG_PATH'; }
        }
        if (!found && source === 'PATH') found = findOnPath(tool.id, { env, platform, isExecutable });
        return { id: tool.id, label: tool.label, purpose: tool.purpose, found: !!found, path: found || '', source };
    });
    const install = platform === 'linux'
        ? linuxInstallHint(osRelease === null ? readOsRelease() : osRelease)
        : { distro: '', command: '', note: '' };
    return {
        managed: false,
        ready: items.every((item) => item.found),
        items,
        missing: items.filter((item) => !item.found).map((item) => item.id),
        install,
        checkedAt: Date.now()
    };
}

// Windows: the tools CKast downloads and checks itself (ToolManager), in
// the same shape as the system check.
function managedToolsStatus(status) {
    const installed = status.installed || {};
    const paths = status.paths || {};
    const items = TOOLS.map((tool) => {
        const found = tool.id === 'mpv' ? !!installed.mpv : !!installed.ffmpeg;
        return { id: tool.id, label: tool.label, purpose: tool.purpose, found, path: found ? paths[tool.id] || '' : '', source: 'CKast' };
    });
    return {
        managed: true,
        ready: !!status.ready,
        items,
        missing: items.filter((item) => !item.found).map((item) => item.id),
        install: { distro: '', command: '', note: 'CKast downloads checked copies from their publishers. No admin rights needed.' },
        phase: status.phase || 'idle',
        progress: Number(status.progress) || 0,
        tool: status.tool || null,
        error: status.error || null,
        checkedAt: Date.now()
    };
}

module.exports = { TOOLS, checkSystemTools, findOnPath, linuxInstallHint, managedToolsStatus };
