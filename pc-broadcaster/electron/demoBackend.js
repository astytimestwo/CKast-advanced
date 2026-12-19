'use strict';
// CKAST_DEMO=<scenario> npm start: the real window, preload and IPC, fed by
// the demo engine instead of the TV service. Nothing on the system is
// touched: no port, no MPV, no settings, no autostart.

const path = require('path');
const { pathToFileURL } = require('url');
const { clipboard } = require('electron');

async function createDemoBackend({ scenario, platform = process.platform }) {
    const engineUrl = pathToFileURL(path.join(__dirname, '../renderer/demo/demoEngine.mjs')).href;
    const { createDemoEngine } = await import(engineUrl);
    const engine = createDemoEngine({
        scenario,
        platform: process.env.CKAST_DEMO_PLATFORM || platform,
        copy: (text) => clipboard.writeText(text)
    });
    return {
        engine,
        services: engine.services,
        getState: () => engine.getState(),
        getStatus: async () => engine.getStatus(),
        getLibrary: () => engine.getLibrary(),
        getTools: () => engine.getTools(),
        on: (event, listener) => engine.on(event, listener),
        start: async () => {},
        isPlaybackActive: async () => false,
        stopEverything: async () => {},
        shutdown: async () => engine.dispose(),
        artworkPath: () => null
    };
}

module.exports = { createDemoBackend };
