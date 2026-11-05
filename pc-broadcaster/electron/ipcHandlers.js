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
        return handler(payload || {});
    });
}

function registerCoreIpc(ipcMain, actions) {
    registerHandle(ipcMain, 'app:get-status', () => actions.getStatus());
    registerHandle(ipcMain, 'player:open', (payload) => actions.openMedia(payload));
    registerHandle(ipcMain, 'player:play', () => actions.play());
    registerHandle(ipcMain, 'player:pause', () => actions.pause());
    registerHandle(ipcMain, 'player:seek', (payload) => actions.seek(payload));
    registerHandle(ipcMain, 'player:set-volume', (payload) => actions.setVolume(payload));
    registerHandle(ipcMain, 'player:set-audio-track', (payload) => actions.setAudioTrack(payload));
    registerHandle(ipcMain, 'player:set-audio-delay', (payload) => actions.setAudioDelay(payload));
    registerHandle(ipcMain, 'player:stop', () => actions.stopPlayer());
    registerHandle(ipcMain, 'tv:start-synced', (payload) => actions.startTvVideo({
        ...payload,
        autoPlay: true
    }));
    registerHandle(ipcMain, 'tv:stop', () => actions.stopTvVideo());
    registerHandle(ipcMain, 'tv:resync', () => actions.resyncTv());
    registerHandle(ipcMain, 'tv:set-options', (payload) => actions.setStreamOptions(payload));
    registerHandle(ipcMain, 'mirror:start', () => actions.startMirror());
    registerHandle(ipcMain, 'mirror:stop', () => actions.stopMirror());
    registerHandle(ipcMain, 'mirror:set-latency', (payload) => ({
        fixedLatency: actions.applyFixedLatencyOptions(payload)
    }));
}

function registerDesktopIpc(ipcMain, services) {
    registerHandle(ipcMain, 'tv:choose-subtitle', () => services.chooseTvSubtitle());
    registerHandle(ipcMain, 'desktop:get-overview', () => services.getOverview());
    registerHandle(ipcMain, 'setup:install', () => services.installTools());
    registerHandle(ipcMain, 'library:get', () => services.getLibrary());
    registerHandle(ipcMain, 'library:scan', () => services.scanLibrary());
    registerHandle(ipcMain, 'library:choose-root', () => services.chooseLibraryRoot());
    registerHandle(ipcMain, 'library:open', (payload) => services.openLibraryItem(payload.id));
    registerHandle(ipcMain, 'settings:set-launch-at-sign-in', (payload) => (
        services.setLaunchAtSignIn(payload.enabled)
    ));
    registerHandle(ipcMain, 'resume:get', () => services.getResume());
    registerHandle(ipcMain, 'resume:restore', () => services.restoreResume());
}

module.exports = {
    assertTrustedSender,
    registerCoreIpc,
    registerDesktopIpc
};
