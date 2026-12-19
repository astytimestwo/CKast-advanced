// window.ckast for a plain browser: the demo engine behind the same API as
// the Electron preload. Used by `npm run demo:browser`
// (renderer/index.html?demo=<scenario>); never loaded inside the app.

import { createDemoEngine } from './demoEngine.mjs';

export function installDemoBridge({ scenario = 'tour', platform = 'linux' } = {}) {
    const engine = createDemoEngine({
        scenario,
        platform,
        copy: (text) => (navigator.clipboard ? navigator.clipboard.writeText(text).catch(() => {}) : undefined)
    });
    const services = engine.services;
    const statusListeners = new Set();
    const libraryListeners = new Set();
    const toolsListeners = new Set();

    const publish = () => {
        if (document.hidden) return;
        const status = engine.getStatus();
        statusListeners.forEach((listener) => listener(status));
    };
    setInterval(publish, 500);
    engine.on('status', publish);
    engine.on('library', () => { const library = engine.getLibrary(); libraryListeners.forEach((listener) => listener(library)); });
    engine.on('tools', () => { const tools = engine.getTools(); toolsListeners.forEach((listener) => listener(tools)); });

    const subscribe = (set) => (callback) => { set.add(callback); return () => set.delete(callback); };
    const bridge = {
        getState: () => services.getState(),
        onStatus: subscribe(statusListeners),
        onLibrary: subscribe(libraryListeners),
        onTools: subscribe(toolsListeners),
        service: { retry: () => services.retryService() },
        player: {
            stop: () => services.stopPlayer(),
            setAudioTrack: (id) => services.setAudioTrack(id),
            setAudioDelay: (seconds) => services.setAudioDelay(seconds),
            nudgeAudioDelay: (seconds) => services.nudgeAudioDelay(seconds)
        },
        subtitles: {
            sendFile: () => services.chooseAndSendSubtitle(),
            setDelay: (seconds) => services.setSubtitleDelay(seconds)
        },
        library: {
            scan: () => services.scanLibrary(),
            chooseRoot: () => services.chooseLibraryRoot(),
            openRoot: () => services.openLibraryRoot(),
            reveal: (id) => services.revealLibraryItem(id)
        },
        settings: { setLaunchAtSignIn: (enabled) => services.setLaunchAtSignIn(enabled) },
        tools: { check: () => services.checkTools(), install: () => services.installTools() },
        mirror: {
            start: () => services.startMirror(),
            stop: () => services.stopMirror(),
            setLatency: (seconds) => services.setMirrorLatency(seconds)
        },
        copyText: (text) => services.copyText(text),
        demo: engine
    };
    window.ckastDemo = engine;
    return bridge;
}
