'use strict';
// Small pieces of the desktop app that differ by platform or that the window
// needs from the service, kept apart from Electron so they can be tested.

const http = require('node:http');
const path = require('node:path');

// Settings and cache folders. Windows keeps Electron's Roaming and Local
// AppData; elsewhere createAppPaths' own XDG defaults apply, so the cache is
// ~/.cache/CKast and not under ~/.config.
function desktopPathOptions({ platform = process.platform, getPath, env = process.env } = {}) {
    if (platform !== 'win32') return { platform };
    return {
        platform,
        appData: getPath('appData'),
        localAppData: env.LOCALAPPDATA || path.dirname(getPath('userData'))
    };
}

// Only Windows downloads its own checked MPV and FFmpeg; other systems use
// the ones installed from their package manager.
function usesManagedTools(platform = process.platform) {
    return platform === 'win32';
}

// The movie folder: the one chosen in this app's Settings, then the
// service's own environment variables, then the platform default. The old
// app's libraryRoot only fed its own list, so it is not adopted silently as
// the folder the TV's movies are matched against.
function chooseLibraryRoot(preferences = {}, env = process.env, fallback) {
    return path.resolve(preferences.movieFolder || env.CKAST_MEDIA_DIR || env.CKAST_LIBRARY_DIR || fallback);
}

// Who holds the port when CKast cannot listen: another CKast (usually
// start-advanced.sh in a terminal) answers /ckast/hello; anything else does not.
function probePortOwner(port, { host = '127.0.0.1', timeoutMs = 1500 } = {}) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (owner) => { if (!settled) { settled = true; resolve(owner); } };
        const request = http.get({ host, port, path: '/ckast/hello', timeout: timeoutMs }, (response) => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', (chunk) => { if (body.length < 4096) body += chunk; });
            response.on('end', () => {
                try { finish(JSON.parse(body).app === 'ckast' ? 'ckast' : 'other'); } catch (_) { finish('other'); }
            });
            response.on('error', () => finish('other'));
        });
        request.on('timeout', () => request.destroy());
        request.on('error', () => finish('other'));
    });
}

// Runs async jobs one after another, in the order they were asked for.
// Lip-sync nudges start from the delay MPV confirmed, so two in flight at
// once would otherwise lose a step.
function createSerialQueue() {
    let tail = Promise.resolve();
    return (job) => {
        const run = tail.then(job);
        tail = run.catch(() => {});
        return run;
    };
}

// CKAST_DEMO=1 (or a scenario name) runs the window on made-up data.
function demoScenario(value) {
    const text = String(value || '').trim();
    if (!text || text === '0' || text.toLowerCase() === 'false') return '';
    return text === '1' || text.toLowerCase() === 'true' ? 'tour' : text;
}

// The MPV state the window shows. Paths stay in the main process except the
// file name.
function pickPlayer(player = {}) {
    return {
        running: !!player.running,
        loaded: !!player.loaded,
        paused: player.paused !== false,
        fileName: player.filePath ? path.basename(player.filePath) : '',
        timePos: Number.isFinite(player.timePos) ? player.timePos : 0,
        duration: Number.isFinite(player.duration) ? player.duration : 0,
        volume: Number.isFinite(player.volume) ? player.volume : 100,
        muted: player.muted === true,
        audioDelay: Number.isFinite(player.audioDelay) ? player.audioDelay : 0,
        audioTracks: Array.isArray(player.audioTracks) ? player.audioTracks.map((track) => ({
            id: track.id, language: track.language || '', title: track.title || '', codec: track.codec || '',
            channels: Number(track.channels) || 0, selected: !!track.selected
        })) : [],
        selectedAudioTrackId: Number.isInteger(player.selectedAudioTrackId) ? player.selectedAudioTrackId : null,
        error: player.error || null
    };
}

module.exports = { chooseLibraryRoot, createSerialQueue, demoScenario, desktopPathOptions, pickPlayer, probePortOwner, usesManagedTools };
