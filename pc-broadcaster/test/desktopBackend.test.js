// The real desktop backend on Linux, with a stand-in for Electron's app:
// system tools from PATH, the XDG folders, port 8080 held by CKast in a
// terminal and freed again, and launch at sign-in written only when asked.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const test = require('node:test');
const { once } = require('node:events');

async function freePort() {
    const probe = net.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    probe.close();
    await once(probe, 'close');
    return port;
}

test('the Linux backend starts beside a terminal CKast, retries, and keeps autostart off by default', { skip: process.platform === 'win32' && 'Linux behaviour' }, async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-backend-'));
    const bin = path.join(home, 'bin');
    fs.mkdirSync(bin);
    for (const tool of ['mpv', 'ffmpeg', 'ffprobe']) {
        fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\nexit 1\n');
        fs.chmodSync(path.join(bin, tool), 0o755);
    }
    const port = await freePort();
    const saved = {};
    const env = {
        XDG_CONFIG_HOME: path.join(home, 'config'),
        XDG_CACHE_HOME: path.join(home, 'cache'),
        CKAST_MEDIA_DIR: path.join(home, 'Movies'),
        PATH: bin,
        PORT: String(port),
        MPV_PATH: undefined,
        FFMPEG_PATH: undefined,
        FFPROBE_PATH: undefined
    };
    for (const [key, value] of Object.entries(env)) {
        saved[key] = process.env[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    fs.mkdirSync(env.CKAST_MEDIA_DIR);

    // ./start-advanced.sh already holds the port.
    const terminal = http.createServer((req, res) => res.end(JSON.stringify({ app: 'ckast', name: 'laptop', port })));
    terminal.listen(port, '0.0.0.0');
    await once(terminal, 'listening');

    const app = {
        getPath: (name) => path.join(env.XDG_CONFIG_HOME, name === 'appData' ? '' : 'ckast-broadcaster'),
        getVersion: () => '1.0.2',
        getAppPath: () => path.join(__dirname, '..'),
        isPackaged: false,
        setLoginItemSettings: () => { throw new Error('not used on Linux'); }
    };
    const copied = [];
    const { createBackend } = require('../electron/backend');
    const backend = createBackend({
        app,
        dialog: {},
        shell: {},
        clipboard: { writeText: (text) => copied.push(text) },
        getWindow: () => null,
        platform: 'linux',
        env: process.env
    });
    t.after(async () => {
        await backend.shutdown('test');
        terminal.close();
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        fs.rmSync(home, { recursive: true, force: true });
    });

    // System tools, untouched environment, XDG folders.
    assert.equal(process.env.MPV_PATH, undefined);
    assert.equal(process.env.FFMPEG_PATH, undefined);
    assert.ok(fs.existsSync(path.join(env.XDG_CACHE_HOME, 'CKast', 'thumbnails')));
    assert.ok(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'CKast')));
    assert.equal(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'ckast-broadcaster')), false);

    await backend.start();
    let state = await backend.getState();
    assert.deepEqual(state.status.service, { state: 'port-busy', port, busyBy: 'ckast', error: null });
    assert.equal(state.meta.platform, 'linux');
    assert.equal(state.tools.managed, false);
    assert.equal(state.tools.ready, true);
    assert.equal(state.tools.items[0].path, path.join(bin, 'mpv'));
    assert.equal(state.preferences.launchAtSignIn, false);
    assert.equal(state.library.root, path.resolve(env.CKAST_MEDIA_DIR));
    assert.equal(state.status.mediaRoot, path.resolve(env.CKAST_MEDIA_DIR));
    assert.equal(state.status.tv.state, 'waiting');
    assert.equal(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'autostart', 'ckast.desktop')), false);

    // The terminal is closed: try again.
    terminal.close();
    await once(terminal, 'close');
    const service = await backend.services.retryService();
    assert.equal(service.state, 'running');
    const hello = await fetch('http://127.0.0.1:' + port + '/ckast/hello').then((response) => response.json());
    assert.equal(hello.app, 'ckast');

    // Launch at sign-in is an explicit choice.
    const on = await backend.services.setLaunchAtSignIn(true);
    assert.equal(on.launchAtSignIn, true);
    const entry = fs.readFileSync(path.join(env.XDG_CONFIG_HOME, 'autostart', 'ckast.desktop'), 'utf8');
    assert.match(entry, new RegExp('Exec=' + process.execPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal((await backend.services.setLaunchAtSignIn(false)).launchAtSignIn, false);
    assert.equal(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'autostart', 'ckast.desktop')), false);
    const settings = JSON.parse(fs.readFileSync(path.join(env.XDG_CONFIG_HOME, 'CKast', 'settings.json'), 'utf8'));
    assert.equal(settings.launchAtSignIn, false);

    // Input from the window is checked before it reaches MPV.
    await assert.rejects(backend.services.nudgeAudioDelay(5), /at most one second/);
    await assert.rejects(backend.services.setAudioTrack('x'), /audio tracks/);
    await assert.rejects(backend.services.copyText(''), /Nothing to copy/);
    assert.equal(await backend.services.copyText('192.168.1.23'), true);
    assert.deepEqual(copied, ['192.168.1.23']);
    await assert.rejects(backend.services.installTools(), /installed on this computer/);
    await assert.rejects(backend.services.startMirror(), /only works on Windows/);

    // Tools that go missing are reported, with the install command.
    fs.rmSync(path.join(bin, 'mpv'));
    const tools = await backend.services.checkTools();
    assert.deepEqual(tools.missing, ['mpv']);
    assert.match(tools.install.command, /mpv ffmpeg/);
    state = await backend.getState();
    assert.equal(state.status.service.state, 'running');
});
