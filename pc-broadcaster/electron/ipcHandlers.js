const TRUSTED_RENDERER_PREFIX = 'ckast://app/';

function assertTrustedSender(event) {
    const url = event && event.senderFrame ? event.senderFrame.url : '';
    if (!url.startsWith(TRUSTED_RENDERER_PREFIX)) {
        throw new Error('Rejected IPC request from an untrusted renderer');
    }
}

function registerHandle(ipcMain, channel, handler) {
    ipcMain.handle(channel, async (event, payload) => {
        assertTrustedSender(event);
        return handler(payload && typeof payload === 'object' ? payload : {});
    });
}

// Every request the window can make, and nothing else. The old TV-stream
// panel's channels (tv:start-synced, burn-in subtitles, quality, fit,
// prebuffer, fixed latency) and the resume card are intentionally absent;
// that server code stays but has no way in from the window.
const REQUEST_CHANNELS = {
    'app:get-state': (services) => services.getState(),
    'service:retry': (services) => services.retryService(),
    'player:stop': (services) => services.stopPlayer(),
    'player:set-audio-track': (services, payload) => services.setAudioTrack(payload.audioTrackId),
    'player:set-audio-delay': (services, payload) => services.setAudioDelay(payload.delaySeconds),
    'player:nudge-audio-delay': (services, payload) => services.nudgeAudioDelay(payload.deltaSeconds),
    'subtitles:send-file': (services) => services.chooseAndSendSubtitle(),
    'subtitles:set-delay': (services, payload) => services.setSubtitleDelay(payload.delaySeconds),
    'library:scan': (services) => services.scanLibrary(),
    'library:choose-root': (services) => services.chooseLibraryRoot(),
    'library:open-root': (services) => services.openLibraryRoot(),
    'library:reveal': (services, payload) => services.revealLibraryItem(payload.id),
    'settings:set-launch-at-sign-in': (services, payload) => services.setLaunchAtSignIn(payload.enabled),
    'tools:check': (services) => services.checkTools(),
    'tools:install': (services) => services.installTools(),
    'mirror:start': (services) => services.startMirror(),
    'mirror:stop': (services) => services.stopMirror(),
    'mirror:set-latency': (services, payload) => services.setMirrorLatency(payload.targetSeconds),
    'app:copy-text': (services, payload) => services.copyText(payload.text)
};

// What the main process pushes to the window.
const PUSH_CHANNELS = ['app:status', 'library:changed', 'tools:changed'];

function registerDesktopIpc(ipcMain, services) {
    for (const [channel, call] of Object.entries(REQUEST_CHANNELS)) {
        registerHandle(ipcMain, channel, (payload) => call(services, payload));
    }
}

module.exports = {
    assertTrustedSender,
    registerDesktopIpc,
    PUSH_CHANNELS,
    REQUEST_CHANNELS
};
