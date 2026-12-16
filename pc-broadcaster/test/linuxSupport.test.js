const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const { createAppPaths } = require('../lib/appPaths');
const { assertDesktopCaptureSupported } = require('../lib/desktopCapture');
const { MpvController, createIpcPath, resolveMpvPath } = require('../lib/mpvController');
const { pathKey } = require('../lib/pathKey');

function withEnv(values, run) {
    const before = {};
    for (const [name, value] of Object.entries(values)) {
        before[name] = process.env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
    const restore = () => {
        for (const [name, value] of Object.entries(before)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    };
    let result;
    try { result = run(); } catch (err) { restore(); throw err; }
    if (result && result.then) return result.finally(restore);
    restore();
    return result;
}

test('Linux keeps settings, cache and movies in the home folder', () => {
    withEnv({ XDG_CONFIG_HOME: undefined, XDG_CACHE_HOME: undefined, CKAST_LIBRARY_DIR: undefined }, () => {
        const paths = createAppPaths({ platform: 'linux' });
        assert.equal(paths.settingsDir, path.join(os.homedir(), '.config', 'CKast'));
        assert.equal(paths.runtimeDir, path.join(os.homedir(), '.cache', 'CKast'));
        assert.equal(paths.libraryRoot, path.join(os.homedir(), 'Videos', 'CKast'));
    });
});

test('MPV listens on a named pipe on Windows and a socket in the runtime folder on Linux', () => {
    withEnv({ XDG_RUNTIME_DIR: '/run/user/1000' }, () => {
        assert.match(createIpcPath('win32'), /^\\\\\.\\pipe\\ckast-mpv-\d+-\d+$/);
        const socket = createIpcPath('linux');
        assert.equal(path.dirname(socket), path.normalize('/run/user/1000'));
        assert.match(path.basename(socket), /^ckast-mpv-\d+-\d+\.sock$/);
    });
});

test('Linux uses the system MPV even when a Windows copy sits in vendor', () => {
    withEnv({ MPV_PATH: undefined }, () => {
        assert.deepEqual(resolveMpvPath('linux'), { command: 'mpv', source: 'PATH', exists: null });
    });
});

test('names that differ only in case are two files on Linux and one on Windows', () => {
    assert.notEqual(pathKey('/m/Movie.mkv', 'linux'), pathKey('/m/movie.mkv', 'linux'));
    assert.equal(pathKey('D:\\Movie.mkv', 'win32'), pathKey('D:\\movie.mkv', 'win32'));
});

test('desktop mirroring is refused with a clear message outside Windows', () => {
    assert.throws(() => assertDesktopCaptureSupported('linux'), /only works on Windows/);
    assert.doesNotThrow(() => assertDesktopCaptureSupported('win32'));
});

const installed = (tool, flag) => spawnSync(tool, [flag], { windowsHide: true }).status === 0;
const canPlay = process.platform !== 'win32' && installed('mpv', '--version') && installed('ffmpeg', '-version');

test('a real MPV opens, plays, seeks and stops a file', { skip: !canPlay && 'needs mpv and ffmpeg on Linux', timeout: 60000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-mpv-'));
    const file = path.join(dir, 'Tone.mkv');
    // Silent and windowless, so it also runs on a machine with no screen or sound.
    fs.writeFileSync(path.join(dir, 'mpv.conf'), 'ao=null\nvo=null\n');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=30', '-c:a', 'aac', file]);
    assert.equal(made.status, 0, String(made.stderr));

    await withEnv({ MPV_HOME: dir, MPV_PATH: undefined, XDG_RUNTIME_DIR: dir }, async () => {
        const player = new MpvController();
        try {
            const opened = await player.open(file);
            assert.equal(opened.audioTracks.length, 1);
            assert.ok(Math.abs(opened.duration - 30) < 1);
            await player.seek(10);
            await player.play();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const { timePos } = await player.refreshCoreProperties();
            assert.ok(timePos > 10.3 && timePos < 13, 'position ' + timePos);
        } finally {
            const child = player.process;
            const exited = child && new Promise((resolve) => child.once('exit', resolve));
            await player.stop();
            await exited;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith('.sock')), []);
    });
    fs.rmSync(dir, { recursive: true, force: true });
});
