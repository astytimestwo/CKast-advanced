const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createTvUsbSyncSession } = require('../lib/tvUsbSyncSession');

function harness() {
    const subtitleCalls = [];
    const replies = [], calls = [], sockets = [], timers = new Map();
    let timerId = 0, failPause = false, drop = false;
    const status = { loaded: false, paused: true };
    const player = {
        getStatus: () => status,
        async open() { status.loaded = true; },
        async stop() { status.loaded = false; status.paused = true; },
        async pause() { calls.push('pause'); if (failPause) { failPause = false; throw Error('MPV rejected pause'); } status.paused = true; },
        async play() { calls.push('play'); status.paused = false; },
        async seek(time) { calls.push(['seek', time]); },
        async setAudioDelay(value) { status.audioDelay = value; },
        async setSpeed() {}
    };
    let session;
    class Socket {
        constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
        send(data) { const message = JSON.parse(data); this.sent.push(message); if (!drop) session.handleMessage(message); }
        close() { this.readyState = 3; if (this.onclose) this.onclose(); }
    }
    function newSession() {
        if (session) session.close();
        session = createTvUsbSyncSession({ player, findLocalMatchingFile: () => 'movie.mkv', send(message) {
            replies.push(message);
            sockets.at(-1).onmessage({ data: JSON.stringify(message) });
        }});
    }
    const storage = { ckast_pc_audio_ip: 'localhost' };
    const context = vm.createContext({ Date, Math, JSON, WebSocket: Socket,
        Player: { setPcSubtitleDelay: value => value, loadPcSubtitle: (name, text) => { subtitleCalls.push({ name, text }); return 3; } },
        localStorage: { getItem: key => storage[key], setItem: (key, value) => { storage[key] = value; } },
        document: { getElementById: () => null },
        setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
        clearTimeout: id => timers.delete(id)
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/ckast-sync.js'), 'utf8'), context);
    newSession();
    const client = context.CkastSync;
    client.init();
    function connect() { const socket = sockets.at(-1); socket.readyState = 1; socket.onopen(); }
    connect();
    return { client, status, calls, replies, sockets, timers, connect, newSession, subtitleCalls,
        idle: () => session.whenIdle(), fail: () => { failPause = true; }, drop: value => { drop = value; },
        tick() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); },
        close() { session.close(); }
    };
}

async function playing(h) {
    h.client.sendEvent({ type: 'open', file: 'movie.mkv' });
    await h.idle();
    h.client.sendEvent({ type: 'play', timePos: 10 });
    await h.idle();
    assert.equal(h.status.paused, false);
}

test('a newer intent supersedes an in-flight pause and duplicate acknowledgements do not seek again', async () => {
    const { createPlaybackIntentReceiver } = require('../lib/playbackIntent');
    let release, paused = true, seeks = 0;
    const acks = [];
    const receiver = createPlaybackIntentReceiver({
        findLocalMatchingFile: () => 'movie.mkv', send: message => acks.push(message),
        player: { getStatus: () => ({ loaded: true }), stop: async () => {}, open: async () => {},
            pause: async () => { if (!release) await new Promise(resolve => { release = resolve; }); paused = true; },
            seek: async () => { seeks++; }, setSpeed: async () => {}, play: async () => { paused = false; } }
    });
    const base = { clientId: 'tv', file: 'movie.mkv', position: 10 };
    receiver.receive({ ...base, revision: 1, state: 'paused' });
    while (!release) await Promise.resolve();
    receiver.receive({ ...base, revision: 2, state: 'playing' });
    release(); await receiver.whenIdle();
    assert.equal(paused, false);
    assert.equal(acks.length, 1); assert.equal(acks[0].revision, 2);
    const priorSeeks = seeks;
    receiver.receive({ ...base, revision: 1, state: 'paused' });
    receiver.receive({ ...base, revision: 2, state: 'playing' });
    await receiver.whenIdle(); assert.equal(seeks, priorSeeks); assert.equal(paused, false);
    receiver.close();
});

test('PAUSED telemetry repairs a dropped pause command', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.drop(true); h.client.sendEvent({ type: 'pause', timePos: 12 });
    assert.equal(h.status.paused, false);
    h.drop(false); h.client.sendEvent({ type: 'sync_state', playbackState: 'PAUSED', currentTime: 12 });
    await h.idle(); assert.equal(h.status.paused, true);
    assert.equal(h.replies.at(-1).type, 'intent_ack');
});

test('MPV failure is not acknowledged and a timer retries without telemetry', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.fail(); h.client.sendEvent({ type: 'pause', timePos: 12 }); await h.idle();
    assert.equal(h.replies.at(-1).type, 'intent_error'); assert.equal(h.status.paused, false);
    h.tick(); await h.idle();
    assert.equal(h.status.paused, true); assert.equal(h.replies.at(-1).type, 'intent_ack');
    assert.equal(h.timers.size, 0);
});

test('disconnected pause replays on reconnect and stale PAUSED samples do not undo Play', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.sockets.at(-1).close();
    h.client.sendEvent({ type: 'pause', timePos: 15 });
    h.newSession(); h.client.connect(); h.connect(); await h.idle();
    assert.equal(h.status.paused, true);
    h.client.sendEvent({ type: 'play', timePos: 15 }); await h.idle();
    h.client.sendEvent({ type: 'sync_state', playbackState: 'PAUSED', currentTime: 10 }); await h.idle();
    assert.equal(h.status.paused, false);
    assert.equal(h.sockets.at(-1).sent.at(-1).intent.position, 15);
});

test('seek holds audio until settlement and respects an intervening pause', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.client.sendEvent({ type: 'seek', targetTime: 100 }); await h.idle();
    assert.equal(h.status.paused, true);
    h.client.sendEvent({ type: 'pause', timePos: 100 }); await h.idle();
    h.client.sendEvent({ type: 'seek_done', timePos: 101 }); await h.idle();
    assert.equal(h.status.paused, true);
});

test('opening starts laptop audio only once the TV picture moves', async t => {
    const h = harness(); t.after(h.close);
    h.client.sendEvent({ type: 'open', file: 'movie.mkv' }); await h.idle();
    h.client.sendEvent({ type: 'sync_state', playbackState: 'PLAYING', currentTime: 0 }); await h.idle();
    assert.equal(h.status.paused, true, 'AVPlay says PLAYING at 0:00 while it still buffers');
    h.client.sendEvent({ type: 'sync_state', playbackState: 'PLAYING', currentTime: 0.4 }); await h.idle();
    assert.equal(h.status.paused, false);
    assert.ok(Math.abs(h.calls.filter(Array.isArray).at(-1)[1] - 0.394) < 1e-9);
});

test('TV buffering pauses laptop audio at the TV position and resumes from there', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.client.sendEvent({ type: 'buffering', active: true, timePos: 42 }); await h.idle();
    assert.equal(h.status.paused, true);
    assert.ok(Math.abs(h.calls.filter(Array.isArray).at(-1)[1] - 41.994) < 1e-9);
    h.client.sendEvent({ type: 'sync_state', playbackState: 'PLAYING', currentTime: 42 }); await h.idle();
    assert.equal(h.status.paused, true, 'a frozen playhead keeps the hold');
    h.client.sendEvent({ type: 'buffering', active: false, timePos: 42.1 }); await h.idle();
    assert.equal(h.status.paused, false);
    assert.ok(Math.abs(h.calls.filter(Array.isArray).at(-1)[1] - 42.094) < 1e-9);
});

test('a pause pressed while the TV buffers survives the end of buffering', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.client.sendEvent({ type: 'buffering', active: true, timePos: 42 }); await h.idle();
    h.client.sendEvent({ type: 'pause', timePos: 42 }); await h.idle();
    h.client.sendEvent({ type: 'buffering', active: false, timePos: 42 }); await h.idle();
    assert.equal(h.status.paused, true);
});

test('a moving TV picture releases the hold when the end of buffering is never reported', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    h.client.sendEvent({ type: 'buffering', active: true, timePos: 42 }); await h.idle();
    for (const time of [42, 42.5, 42.9]) {
        h.client.sendEvent({ type: 'sync_state', playbackState: 'PLAYING', currentTime: time }); await h.idle();
        assert.equal(h.status.paused, true);
    }
    h.client.sendEvent({ type: 'sync_state', playbackState: 'PLAYING', currentTime: 43.2 }); await h.idle();
    assert.equal(h.status.paused, false);
});

test('an old socket callback cannot disconnect a replacement connection', async t => {
    const h = harness(); t.after(h.close);
    const old = h.sockets[0]; h.client.connect(); h.connect(); old.onclose();
    assert.equal(h.client.isConnected(), true);
    h.client.setPcIp(''); assert.equal(h.client.isConnected(), false);
});



test('TV subtitle acknowledgements are idempotent and reject another movie', async t => {
    const h = harness(); t.after(h.close); await playing(h);
    const socket = h.sockets.at(-1), intent = socket.sent.at(-1).intent;
    const message = { type: 'subtitle_load', id: 'subs-1', clientId: intent.clientId, mediaId: intent.mediaId, name: 'movie.srt', text: 'captions' };
    socket.onmessage({ data: JSON.stringify(message) });
    socket.onmessage({ data: JSON.stringify(message) });
    assert.equal(h.subtitleCalls.length, 1);
    assert.equal(socket.sent.at(-1).cueCount, 3);
    socket.onmessage({ data: JSON.stringify({ ...message, id: 'delay-1', type: 'subtitle_delay', delaySeconds: -0.5 }) });
    assert.equal(socket.sent.at(-1).delaySeconds, -0.5);
    h.client.sendEvent({ type: 'open', file: 'another.mkv' }); await h.idle();
    socket.onmessage({ data: JSON.stringify(message) });
    assert.match(socket.sent.at(-1).error, /movie has changed/);
    assert.equal(h.subtitleCalls.length, 1);
});

test('laptop audio is placed 6 ms behind the TV position on every sync seek', async () => {
    const { createPlaybackIntentReceiver, PC_AUDIO_DELAY_SECONDS } = require('../lib/playbackIntent');
    assert.equal(PC_AUDIO_DELAY_SECONDS, 0.006);
    const seeks = [];
    const status = { loaded: false, paused: true };
    const player = {
        getStatus: () => status, stop: async () => { status.loaded = false; },
        open: async () => { status.loaded = true; }, pause: async () => {}, play: async () => {},
        seek: async (time) => { seeks.push(time); }, setSpeed: async () => {}
    };
    const receiver = createPlaybackIntentReceiver({ player, findLocalMatchingFile: () => 'C:/media/movie.mkv' });
    receiver.receive({ clientId: 'tv', revision: 1, state: 'playing', position: 10, file: 'movie.mkv' });
    await receiver.whenIdle();
    receiver.receive({ clientId: 'tv', revision: 2, state: 'playing', position: 0.002, file: 'movie.mkv' });
    await receiver.whenIdle();
    assert.equal(seeks.length, 2);
    assert.ok(Math.abs(seeks[0] - 9.994) < 1e-9, 'seek lands 6 ms before the TV position');
    assert.equal(seeks[1], 0, 'never seeks before the start of the file');
});
