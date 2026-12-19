'use strict';
// Screenshots of every screen and state for docs/ui, taken from the real
// window in demo mode:
//   CKAST_DEMO=tour CKAST_DEMO_CAPTURE=../docs/ui npm start
// CKAST_DEMO_PLATFORM=win32 with CKAST_DEMO_SHOTS=windows takes the
// Windows-only screens.

const fs = require('fs');
const path = require('path');

const OPEN_SHEET = (id) => `document.querySelector('.movie-frame') && [...document.querySelectorAll('.sheet-grid > li')].find((item) => item.dataset.key === ${JSON.stringify(id)}).querySelector('button').click()`;
const FILTER = (id) => `document.querySelector('.segmented [data-filter=${JSON.stringify(id)}]').click()`;

const SHOTS = {
    linux: [
        { file: 'tonight-waiting.png', scenario: 'waiting', route: 'tonight' },
        { file: 'tonight-connected.png', scenario: 'connected', route: 'tonight' },
        { file: 'tonight-playing.png', scenario: 'playing', route: 'tonight' },
        { file: 'tonight-subtitles-sending.png', scenario: 'sending', route: 'tonight', wait: 1500 },
        { file: 'tonight-picture-only-subtitles.png', scenario: 'picture-only', route: 'tonight' },
        { file: 'tonight-no-matching-file.png', scenario: 'no-match', route: 'tonight' },
        { file: 'tonight-two-laptop-copies.png', scenario: 'two-copies', route: 'tonight' },
        { file: 'tonight-reconnecting.png', scenario: 'reconnecting', route: 'tonight' },
        { file: 'port-8080-in-use.png', scenario: 'port-busy', route: 'tonight' },
        { file: 'port-8080-other-program.png', scenario: 'port-other', route: 'tonight' },
        { file: 'tonight-missing-tools.png', scenario: 'missing-tools', route: 'tonight' },
        { file: 'tonight-keyboard-lip-sync.png', scenario: 'playing', route: 'tonight', keys: ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', ']', ']'] },
        { file: 'tonight-srt-sent.png', scenario: 'playing', route: 'tonight', script: "document.querySelector('.subs-tools .btn').click()", wait: 1500 },
        { file: 'library.png', scenario: 'playing', route: 'library' },
        { file: 'library-keyboard.png', scenario: 'playing', route: 'library', keys: ['/', 'Down', 'Right'] },
        { file: 'library-play-from-usb.png', scenario: 'playing', route: 'library', script: FILTER('usb') },
        { file: 'library-movie-over-25-mbps.png', scenario: 'playing', route: 'library', script: OPEN_SHEET('dunes') },
        { file: 'library-movie-streams.png', scenario: 'playing', route: 'library', script: OPEN_SHEET('salt') },
        { file: 'library-empty.png', scenario: 'empty-library', route: 'library' },
        { file: 'library-missing-ffprobe.png', scenario: 'missing-tools', route: 'library' },
        { file: 'wifi-check.png', scenario: 'connected', route: 'wifi' },
        { file: 'wifi-check-testing.png', scenario: 'speed-testing', route: 'wifi' },
        { file: 'wifi-check-result.png', scenario: 'speed-result', route: 'wifi', wait: 1400 },
        { file: 'settings.png', scenario: 'playing', route: 'settings' },
        { file: 'settings-missing-tools.png', scenario: 'missing-tools', route: 'settings' }
    ],
    windows: [
        { file: 'windows-first-run.png', scenario: 'missing-tools', route: 'tonight' },
        { file: 'windows-mirroring.png', scenario: 'connected', route: 'mirror' },
        { file: 'windows-settings.png', scenario: 'playing', route: 'settings' }
    ]
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForReady(contents) {
    for (let i = 0; i < 100; i++) {
        if (await contents.executeJavaScript("document.documentElement.dataset.ready === 'true'")) return;
        await delay(100);
    }
    throw new Error('The window never finished loading');
}

async function load(contents, url) {
    try {
        await contents.loadURL(url);
    } catch (err) {
        // A navigation that something else interrupted (ERR_ABORTED): once more.
        if (!/\(-3\)/.test(String(err && err.message))) throw err;
        await delay(300);
        await contents.loadURL(url);
    }
}

// The tour scenario as it unfolds: waiting, the TV connecting, the movie
// opening, subtitles landing one by one.
const TOUR_FRAMES = [
    { file: 'tour-1-waiting.png', at: 1500 },
    { file: 'tour-2-connected.png', at: 4600 },
    { file: 'tour-3-opening.png', at: 6600 },
    { file: 'tour-4-subtitles-travel.png', at: 9000 },
    { file: 'tour-5-subtitles-landed.png', at: 14500 }
];

async function captureTour({ window, backend, outputDir }) {
    backend.engine.setScenario('tour');
    const loaded = Date.now();
    await load(window.webContents, 'ckast://app/index.html?shot=tour#tonight');
    await waitForReady(window.webContents);
    for (const frame of TOUR_FRAMES) {
        await delay(Math.max(0, loaded + frame.at - Date.now()));
        const image = await window.webContents.capturePage();
        fs.writeFileSync(path.join(outputDir, frame.file), image.toPNG());
        console.log('[demo capture]', frame.file);
    }
}

async function captureDemo({ getWindow, backend, outputDir }) {
    const shots = SHOTS[process.env.CKAST_DEMO_SHOTS || 'linux'] || [];
    const only = process.env.CKAST_DEMO_ONLY ? new RegExp(process.env.CKAST_DEMO_ONLY) : null;
    fs.mkdirSync(outputDir, { recursive: true });
    const window = getWindow();
    if (window.webContents.isLoading()) await new Promise((resolve) => window.webContents.once('did-stop-loading', resolve));
    window.setSize(Number(process.env.CKAST_DEMO_WIDTH) || 1340, Number(process.env.CKAST_DEMO_HEIGHT) || 860);
    await delay(400);
    if (process.env.CKAST_DEMO_SHOTS === 'tour') {
        await captureTour({ window, backend, outputDir });
        return;
    }
    let count = 0;
    for (const shot of shots) {
        if (only && !only.test(shot.file)) continue;
        backend.engine.setScenario(shot.scenario);
        // A new query string makes every shot a fresh page, not a hash change.
        count += 1;
        await load(window.webContents, 'ckast://app/index.html?shot=' + count + '#' + shot.route);
        await waitForReady(window.webContents);
        await delay(900);
        if (shot.script) {
            await window.webContents.executeJavaScript(shot.script);
            await delay(700);
        }
        for (const key of shot.keys || []) {
            // Real key presses, so focus rings show as they do for keyboard users.
            window.webContents.sendInputEvent({ type: 'keyDown', keyCode: key });
            if (key.length === 1) window.webContents.sendInputEvent({ type: 'char', keyCode: key });
            window.webContents.sendInputEvent({ type: 'keyUp', keyCode: key });
            await delay(120);
        }
        if (shot.keys) await delay(600);
        await delay(shot.wait || 0);
        const image = await window.webContents.capturePage();
        const file = path.join(outputDir, shot.file);
        fs.writeFileSync(file, image.toPNG());
        console.log('[demo capture]', file, JSON.stringify(image.getSize()));
    }
}

module.exports = { captureDemo, SHOTS, TOUR_FRAMES };
