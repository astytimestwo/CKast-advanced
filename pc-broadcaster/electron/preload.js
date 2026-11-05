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

contextBridge.exposeInMainWorld('ckast', {
    app: {
        getStatus: () => invoke('app:get-status'),
        getOverview: () => invoke('desktop:get-overview'),
        onStatusChanged: (callback) => subscribe('app:status-changed', callback)
    },
    setup: {
        install: () => invoke('setup:install'),
        onStatusChanged: (callback) => subscribe('setup:status-changed', callback)
    },
    library: {
        get: () => invoke('library:get'),
        scan: () => invoke('library:scan'),
        chooseRoot: () => invoke('library:choose-root'),
        open: (id) => invoke('library:open', { id }),
        onChanged: (callback) => subscribe('library:changed', callback)
    },
    resume: {
        get: () => invoke('resume:get'),
        restore: () => invoke('resume:restore')
    },
    settings: {
        setLaunchAtSignIn: (enabled) => invoke('settings:set-launch-at-sign-in', { enabled })
    },
    player: {
        open: (options) => invoke('player:open', options),
        play: () => invoke('player:play'),
        pause: () => invoke('player:pause'),
        seek: (time, autoPlay) => invoke('player:seek', { time, autoPlay }),
        setVolume: (volume) => invoke('player:set-volume', { volume }),
        setAudioTrack: (audioTrackId) => invoke('player:set-audio-track', { audioTrackId }),
        setAudioDelay: (delaySeconds) => invoke('player:set-audio-delay', { delaySeconds }),
        stop: () => invoke('player:stop')
    },
    tv: {
        chooseSubtitle: () => invoke('tv:choose-subtitle'),
        startSynced: (options) => invoke('tv:start-synced', options),
        stop: () => invoke('tv:stop'),
        resync: () => invoke('tv:resync'),
        setOptions: (options) => invoke('tv:set-options', options)
    },
    mirror: {
        start: () => invoke('mirror:start'),
        stop: () => invoke('mirror:stop'),
        setLatency: (options) => invoke('mirror:set-latency', options)
    }
});
