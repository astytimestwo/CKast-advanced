const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const serverSource = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

test('server exposes reusable desktop actions without listening when imported', () => {
    assert.match(serverSource, /const actions = \{/);
    assert.match(serverSource, /if \(require\.main === module\)/);
    assert.match(serverSource, /module\.exports = \{[\s\S]*actions,[\s\S]*startNetworkServer,[\s\S]*shutdown/);
});

test('desktop actions retain the existing playback entry points', () => {
    for (const action of [
        'getStatus',
        'openMedia',
        'play',
        'pause',
        'seek',
        'setVolume',
        'setAudioTrack',
        'stopPlayer',
        'startTvVideo',
        'stopTvVideo',
        'resyncTv',
        'setStreamOptions',
        'startMirror',
        'stopMirror'
    ]) {
        assert.match(serverSource, new RegExp('\\b' + action + '\\b'));
    }
});

test('Electron renderer is isolated behind an allowlisted preload bridge', () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
    const mainSource = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
    const preloadSource = fs.readFileSync(path.join(__dirname, '../electron/preload.js'), 'utf8');

    assert.equal(packageJson.main, 'electron/main.js');
    assert.equal(packageJson.devDependencies.electron, '43.1.1');
    assert.match(mainSource, /contextIsolation:\s*true/);
    assert.match(mainSource, /nodeIntegration:\s*false/);
    assert.match(mainSource, /sandbox:\s*true/);
    assert.match(mainSource, /setWindowOpenHandler/);
    assert.match(mainSource, /will-navigate/);
    assert.match(preloadSource, /contextBridge\.exposeInMainWorld\('ckast'/);
    assert.doesNotMatch(preloadSource, /send:\s*ipcRenderer\.send|invoke:\s*ipcRenderer\.invoke/);
    assert.match(preloadSource, /library:/);
    assert.match(preloadSource, /resume:/);
    assert.match(preloadSource, /setup:/);
});

test('desktop lifecycle uses one instance and asks before closing active casting', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
    assert.match(mainSource, /requestSingleInstanceLock/);
    assert.match(mainSource, /Stop and Exit/);
    assert.match(mainSource, /Keep Running/);
    assert.match(mainSource, /Cancel/);
    assert.match(mainSource, /new ToolManager/);
    assert.match(mainSource, /new LibraryService/);
    assert.match(mainSource, /buildSessionSnapshot/);
    assert.match(mainSource, /cacheDir:\s*appPaths\.thumbnailDir/);
});

test('launch-at-sign-in is a real persisted Electron preference', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
    const preloadSource = fs.readFileSync(path.join(__dirname, '../electron/preload.js'), 'utf8');
    const ipcSource = fs.readFileSync(path.join(__dirname, '../electron/ipcHandlers.js'), 'utf8');
    const rendererSource = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');

    assert.match(mainSource, /setLoginItemSettings\(buildLoginItemSettings/);
    assert.doesNotMatch(mainSource, /app\.isPackaged \|\| process\.platform/);
    assert.match(mainSource, /preferences:\s*getPreferences\(\)/);
    assert.match(mainSource, /setLaunchAtSignIn/);
    assert.match(ipcSource, /settings:set-launch-at-sign-in/);
    assert.match(preloadSource, /settings:\s*\{[\s\S]*setLaunchAtSignIn/);
    assert.match(rendererSource, /api\.settings\.setLaunchAtSignIn/);
    assert.match(html, /button id=['"]launch-at-sign-in['"]/);
    assert.match(html, /id=['"]tv-service-status['"] class=['"]status-text success['"]/);
    assert.match(html, /id=['"]tools-status['"] class=['"]status-text success['"]/);
});
