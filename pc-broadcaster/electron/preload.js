const { contextBridge, ipcRenderer } = require('electron');

function invoke(channel, payload) {
    return ipcRenderer.invoke(channel, payload);
}

function subscribe(channel, callback) {
    if (typeof callback !== 'function') throw new TypeError('Subscriber must be a function');
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
}

// The window's whole reach into CKast: named requests only, no generic
// invoke or send, no Node.
contextBridge.exposeInMainWorld('ckast', {
    getState: () => invoke('app:get-state'),
    onStatus: (callback) => subscribe('app:status', callback),
    onLibrary: (callback) => subscribe('library:changed', callback),
    onTools: (callback) => subscribe('tools:changed', callback),
    service: {
        retry: () => invoke('service:retry')
    },
    player: {
        stop: () => invoke('player:stop'),
        setAudioTrack: (audioTrackId) => invoke('player:set-audio-track', { audioTrackId }),
        setAudioDelay: (delaySeconds) => invoke('player:set-audio-delay', { delaySeconds }),
        nudgeAudioDelay: (deltaSeconds) => invoke('player:nudge-audio-delay', { deltaSeconds })
    },
    subtitles: {
        sendFile: () => invoke('subtitles:send-file'),
        setDelay: (delaySeconds) => invoke('subtitles:set-delay', { delaySeconds })
    },
    library: {
        scan: () => invoke('library:scan'),
        chooseRoot: () => invoke('library:choose-root'),
        openRoot: () => invoke('library:open-root'),
        reveal: (id) => invoke('library:reveal', { id })
    },
    settings: {
        setLaunchAtSignIn: (enabled) => invoke('settings:set-launch-at-sign-in', { enabled })
    },
    tools: {
        check: () => invoke('tools:check'),
        install: () => invoke('tools:install')
    },
    mirror: {
        start: () => invoke('mirror:start'),
        stop: () => invoke('mirror:stop'),
        setLatency: (targetSeconds) => invoke('mirror:set-latency', { targetSeconds })
    },
    copyText: (text) => invoke('app:copy-text', { text })
});
