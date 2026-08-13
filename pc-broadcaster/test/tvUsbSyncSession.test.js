const assert = require('assert');
const test = require('node:test');

const { createTvUsbSyncSession } = require('../lib/tvUsbSyncSession');

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function createHarness(options = {}) {
    const calls = [];
    const status = {
        loaded: options.loaded !== false,
        paused: options.paused === true
    };
    const player = {
        getStatus() {
            return { ...status };
        },
        async open(filePath) {
            calls.push(['open', filePath]);
            status.loaded = true;
            status.paused = true;
        },
        async play() {
            calls.push(['play']);
            status.paused = false;
        },
        async pause() {
            calls.push(['pause']);
            status.paused = true;
        },
        async seek(time) {
            calls.push(['seek', time]);
        },
        async setSpeed(speed) {
            calls.push(['speed', speed]);
        },
        async stop() {
            calls.push(['stop']);
            status.loaded = false;
            status.paused = true;
        },
        ...options.player
    };
    const errors = [];
    const session = createTvUsbSyncSession({
        player,
        findLocalMatchingFile: () => 'C:\\media\\movie.mkv',
        reportError: (label, err) => errors.push([label, err]),
        seekDebounceMs: options.seekDebounceMs ?? 0,
        seekFallbackMs: options.seekFallbackMs ?? 10,
        openStartMs: options.openStartMs ?? 0
    });

    return { calls, errors, player, session, status };
}

test('seek without seek_done resumes through the fallback when playback is desired', async (t) => {
    const { calls, errors, session } = createHarness();
    t.after(() => session.close());

    session.handleMessage({ type: 'play', timePos: 5 });
    await session.whenIdle();
    calls.length = 0;

    session.handleMessage({ type: 'seek', targetTime: 30 });
    await wait(5);
    await session.whenIdle();

    assert.deepEqual(calls, [
        ['pause'],
        ['seek', 30],
        ['speed', 1]
    ]);

    await wait(15);
    await session.whenIdle();

    assert.deepEqual(calls, [
        ['pause'],
        ['seek', 30],
        ['speed', 1],
        ['speed', 1],
        ['play']
    ]);
    assert.equal(session.getState().desiredPlaying, true);
    assert.equal(session.getState().phase, 'playing');
    assert.deepEqual(errors, []);
});

test('seek_done performs final alignment and resumes only after the TV settles', async (t) => {
    const { calls, session } = createHarness({ seekFallbackMs: 100 });
    t.after(() => session.close());

    session.handleMessage({ type: 'play' });
    await session.whenIdle();
    calls.length = 0;

    session.handleMessage({ type: 'seek', targetTime: 40 });
    await wait(5);
    await session.whenIdle();
    session.handleMessage({ type: 'seek_done', timePos: 41.25 });
    await session.whenIdle();

    assert.deepEqual(calls, [
        ['pause'],
        ['seek', 40],
        ['speed', 1],
        ['seek', 41.25],
        ['speed', 1],
        ['play']
    ]);
    assert.equal(session.getState().seeking, false);
});

test('seeking while paused remains paused after seek_done', async (t) => {
    const { calls, session, status } = createHarness();
    t.after(() => session.close());

    session.handleMessage({ type: 'pause', timePos: 12 });
    await session.whenIdle();
    calls.length = 0;

    session.handleMessage({ type: 'seek', targetTime: 55 });
    await wait(5);
    await session.whenIdle();
    session.handleMessage({ type: 'seek_done', timePos: 55.5 });
    await session.whenIdle();

    assert.equal(calls.some(([name]) => name === 'play'), false);
    assert.deepEqual(calls, [
        ['pause'],
        ['seek', 55],
        ['speed', 1],
        ['seek', 55.5],
        ['pause']
    ]);
    assert.equal(status.paused, true);
    assert.equal(session.getState().desiredPlaying, false);
    assert.equal(session.getState().phase, 'paused');
});

test('rapid pause then play executes MPV commands in message order', async (t) => {
    const calls = [];
    let releasePause;
    let pauseStarted;
    const started = new Promise((resolve) => { pauseStarted = resolve; });
    const pauseGate = new Promise((resolve) => { releasePause = resolve; });
    const { session } = createHarness({
        player: {
            async pause() {
                calls.push('pause:start');
                pauseStarted();
                await pauseGate;
                calls.push('pause:end');
            },
            async seek(time) {
                calls.push('seek:' + time);
            },
            async setSpeed(speed) {
                calls.push('speed:' + speed);
            },
            async play() {
                calls.push('play');
            }
        }
    });
    t.after(() => session.close());

    session.handleMessage({ type: 'pause', timePos: 10 });
    session.handleMessage({ type: 'play', timePos: 11 });
    await started;

    assert.deepEqual(calls, ['pause:start']);
    releasePause();
    await session.whenIdle();

    assert.deepEqual(calls, [
        'pause:start',
        'pause:end',
        'seek:10',
        'seek:11',
        'speed:1',
        'play'
    ]);
    assert.equal(session.getState().desiredPlaying, true);
});

test('stale PAUSED telemetry cannot override an explicit play command', async (t) => {
    const { calls, session, status } = createHarness({ paused: true });
    t.after(() => session.close());

    session.handleMessage({ type: 'play', timePos: 20 });
    await session.whenIdle();
    calls.length = 0;

    session.handleMessage({
        type: 'sync_state',
        state: 'PAUSED',
        currentTime: 20
    });
    await wait(5);
    await session.whenIdle();

    assert.deepEqual(calls, []);
    assert.equal(status.paused, false);
    assert.equal(session.getState().desiredPlaying, true);
});

