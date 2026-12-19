const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createTvSubtitleRelay, MAX_SRT_BYTES } = require('../lib/tvSubtitleRelay');
const SRT = '1\n00:00:01,000 --> 00:00:20,000\nHello <i>world</i>\n\n2\n00:00:21,000 --> 00:00:22,000\nNext\n';
const movie = { clientId: 'tv', mediaId: 'movie-1', file: 'movie.mkv', state: 'playing' };
function setup(t, options) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-srt-'));
    const file = path.join(root, 'captions.srt'); fs.writeFileSync(file, SRT);
    const relay = createTvSubtitleRelay(options);
    const sent = [];
    const socket = { readyState: 1, send: data => sent.push(JSON.parse(data)) };
    relay.attach(socket); relay.receive(socket, { intent: movie });
    t.after(() => { relay.close(); fs.rmSync(root, { recursive: true, force: true }); });
    return { relay, socket, sent, file };
}
async function until(fn) {
    for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw Error('Timed out waiting for test condition');
}
test('SRT transfer waits for TV acknowledgement and retries a dropped message', async t => {
    const h = setup(t, { retryMs: 10 });
    const transfer = h.relay.sendFile(h.file);
    await until(() => h.sent.length >= 2);
    assert.equal(h.sent[0].id, h.sent[1].id); assert.equal(h.sent[0].text, SRT);
    h.relay.receive(h.socket, { type: 'subtitle_ack', id: h.sent[0].id, cueCount: 2 });
    assert.deepEqual(await transfer, { name: 'captions.srt', cueCount: 2 });
});
test('changing movie cancels transfer instead of applying subtitles to the next movie', async t => {
    const h = setup(t);
    const transfer = h.relay.sendFile(h.file);
    const rejected = assert.rejects(transfer, /movie changed/);
    await until(() => h.sent.length);
    h.relay.receive(h.socket, { intent: { ...movie, mediaId: 'next' } });
    await rejected;
});
test('subtitle file validation and TV parse errors reach the PC', async t => {
    const h = setup(t);
    await assert.rejects(h.relay.sendFile('captions.mkv'), /SRT/);
    fs.writeFileSync(h.file, Buffer.alloc(MAX_SRT_BYTES + 1));
    await assert.rejects(h.relay.sendFile(h.file), /2 MB/);
    fs.writeFileSync(h.file, 'not subtitles');
    await assert.rejects(h.relay.sendFile(h.file), /timestamps/);
    fs.writeFileSync(h.file, SRT);
    const transfer = h.relay.sendFile(h.file); const rejected = assert.rejects(transfer, /No valid cues/);
    await until(() => h.sent.length);
    h.relay.receive(h.socket, { type: 'subtitle_ack', id: h.sent[0].id, error: 'No valid cues' });
    await rejected;
});
test('unresponsive TV gives a bounded error and UTF-16 subtitles decode correctly', async t => {
    const h = setup(t, { timeoutMs: 60, retryMs: 10 });
    fs.writeFileSync(h.file, Buffer.concat([Buffer.from([255, 254]), Buffer.from(SRT, 'utf16le')]));
    await assert.rejects(h.relay.sendFile(h.file), /did not confirm/);
    assert.equal(h.sent[0].text, SRT);
});

test('desktop server sends SRT through its real sync websocket and shuts it down cleanly', async t => {
    const { once } = require('node:events');
    const WebSocket = require('ws');
    const { startNetworkServer, shutdown, actions } = require('../server');
    const h = setup(t);
    const server = await startNetworkServer(0, '127.0.0.1');
    t.after(() => shutdown('test'));
    const socket = new WebSocket('ws://127.0.0.1:' + server.address().port + '/sync');
    socket.on('message', data => {
        const message = JSON.parse(data);
        if (message.type === 'subtitle_delay') socket.send(JSON.stringify({ type: 'subtitle_ack', id: message.id, delaySeconds: message.delaySeconds }));
        if (message.type === 'subtitle_load') {
            assert.equal(message.text, SRT);
            socket.send(JSON.stringify({ type: 'subtitle_ack', id: message.id, cueCount: 2 }));
        }
    });
    await once(socket, 'open');
    // No playback command: exercise subtitle transport without launching MPV.
    socket.send(JSON.stringify({ type: 'sync_state', intent: movie }));
    for (let i = 0; i < 100; i++) {
        if ((await actions.getStatus()).tvSubtitles.available) break;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal((await actions.sendTvSubtitle(h.file)).cueCount, 2);
    const base = 'http://127.0.0.1:' + server.address().port;
    const page = await fetch(base + '/subtitles/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Send to TV/);
    const status = await fetch(base + '/subtitles/status').then(response => response.json());
    assert.equal(status.available, true);
    const uploaded = await fetch(base + '/subtitles/send', {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Subtitle-Name': encodeURIComponent('My captions.srt') }, body: SRT
    });
    assert.equal(uploaded.status, 200);
    assert.deepEqual(await uploaded.json(), { name: 'My captions.srt', cueCount: 2 });
    const adjusted = await fetch(base + '/subtitles/delay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delaySeconds: 1.5 }) });
    assert.deepEqual(await adjusted.json(), { delaySeconds: 1.5 });
    const badDelay = await fetch(base + '/subtitles/delay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delaySeconds: 61 }) });
    assert.equal(badDelay.status, 400);
    const invalid = await fetch(base + '/subtitles/send', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Subtitle-Name': 'bad.srt' }, body: 'not subtitles' });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /timestamps/);
    const foreign = await fetch(base + '/subtitles/send', { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/octet-stream' }, body: SRT });
    assert.equal(foreign.status, 403);
    const oversized = await fetch(base + '/subtitles/send', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Subtitle-Name': 'large.srt' }, body: Buffer.alloc(MAX_SRT_BYTES + 1) });
    assert.equal(oversized.status, 413);
    await shutdown('test');
    assert.equal(server.listening, false);
});

test('PC SRT uses the existing TV overlay, follows seeks, survives long cues, and turns off', () => {
    let position = 2000, timerId = 0;
    const intervals = new Map(), timeouts = new Map();
    function element() { return { style: {}, textContent: '', firstChild: null, classList: { add() {}, remove() {}, contains() { return false; } }, appendChild(child) { this.firstChild = child; }, removeChild() { this.firstChild = null; }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080 }) }; }
    const overlay = element(), video = element();
    const av = new Proxy({ getCurrentTime: () => position, getDuration: () => 60000, getState: () => 'PLAYING', getTotalTrackInfo: () => [], getCurrentStreamInfo: () => [], prepareAsync: success => success() }, { get: (object, key) => object[key] || (() => {}) });
    const ctx = vm.createContext({ console, window: {}, webapis: { avplay: av },
        document: { getElementById: id => id === 'subtitle-overlay' ? overlay : video, createElement: element },
        setInterval: fn => { intervals.set(++timerId, fn); return timerId; }, clearInterval: id => intervals.delete(id),
        setTimeout: fn => { timeouts.set(++timerId, fn); return timerId; }, clearTimeout: id => timeouts.delete(id)
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/player.js'), 'utf8'), ctx);
    const player = ctx.Player;
    player.open('http://example.invalid/movie.mkv', {});
    assert.equal(player.loadPcSubtitle('captions.srt', SRT), 2);
    const tick = () => [...intervals.values()].forEach(fn => fn());
    tick(); assert.equal(overlay.firstChild.textContent, 'Hello world');
    player.setPcSubtitleDelay(2); tick(); assert.equal(overlay.textContent, '');
    position = 4000; tick(); assert.equal(overlay.firstChild.textContent, 'Hello world');
    player.setPcSubtitleDelay(-2); position = 0; tick(); assert.equal(overlay.firstChild.textContent, 'Hello world');
    player.setPcSubtitleDelay(0);
    assert.throws(() => player.setPcSubtitleDelay(61), /between/);
    position = 15000; tick(); assert.equal(overlay.firstChild.textContent, 'Hello world');
    position = 21500; tick(); assert.equal(overlay.firstChild.textContent, 'Next');
    position = 2000; tick(); assert.equal(overlay.firstChild.textContent, 'Hello world');
    assert.ok(player.getTracks().subtitle.some(track => track.name.includes('PC: captions.srt')));
    player.setSubtitleTrack(-1); tick(); assert.equal(overlay.textContent, '');
    assert.throws(() => player.loadPcSubtitle('invalid.srt', 'bad'), /No valid/);
    player.stop(); assert.throws(() => player.loadPcSubtitle('captions.srt', SRT), /Open a movie/);
});

const TRACKS = [
    { key: 'emb:5', lang: 'eng', label: 'English', name: 'movie.5.eng.srt', text: SRT },
    { key: 'emb:6', lang: 'eng', label: 'English SDH', name: 'movie.6.eng.srt', text: SRT },
    { key: 'side:movie.hin.srt', lang: 'hin', label: 'Hindi · movie.hin', name: 'movie.hin.srt', text: SRT }
];
function autoSetup(t, options = {}) {
    const asked = [];
    const relay = createTvSubtitleRelay({
        retryMs: 1000, autoRetryDelayMs: 10,
        autoTracks: file => { asked.push(file); return Promise.resolve(options.tracks ? options.tracks(file) : TRACKS); },
        ...options
    });
    const sent = [];
    const socket = { readyState: 1, send: data => sent.push(JSON.parse(data)) };
    relay.attach(socket);
    relay.receive(socket, CLIENT_INFO);
    t.after(() => relay.close());
    const ack = (message, extra = {}) => relay.receive(socket, { type: 'subtitle_ack', id: message.id, ...extra });
    return { relay, socket, sent, asked, ack };
}
const CLIENT_INFO = { type: 'client_info', features: ['pc-subtitle-tracks'] };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a new TV movie sends its laptop tracks one at a time, unselected, and reports them', async t => {
    const h = autoSetup(t);
    h.relay.receive(h.socket, { intent: movie });
    h.relay.receive(h.socket, { intent: movie }); // same movie again: no second collection
    await until(() => h.sent.length === 1);
    assert.deepEqual(h.asked, ['movie.mkv']);
    const first = h.sent[0];
    assert.equal(first.type, 'subtitle_load');
    assert.deepEqual({ key: first.key, lang: first.lang, label: first.label, select: first.select, mediaId: first.mediaId, clientId: first.clientId },
        { key: 'emb:5', lang: 'eng', label: 'English', select: false, mediaId: 'movie-1', clientId: 'tv' });
    assert.equal(h.relay.getStatus().autoSubtitles.state, 'sending');
    await pause(20);
    assert.equal(h.sent.length, 1, 'next track waits for the acknowledgement');
    h.ack(first, { cueCount: 2 });
    await until(() => h.sent.length === 2);
    assert.equal(h.sent[1].key, 'emb:6');
    h.ack(h.sent[1], { cueCount: 2 });
    h.ack(h.sent[2], { cueCount: 2 });
    const status = h.relay.getStatus();
    assert.equal(status.autoSubtitles.state, 'done');
    assert.deepEqual(status.autoSubtitles.tracks.map(track => [track.label, track.state, track.cueCount]),
        [['English', 'loaded', 2], ['English SDH', 'loaded', 2], ['Hindi · movie.hin', 'loaded', 2]]);
    assert.equal(status.delaySeconds, 0);
    assert.equal(status.available, true);
});

test('a TV that is not ready yet gets the track again with a fresh id until it accepts', async t => {
    const h = autoSetup(t);
    h.relay.receive(h.socket, { intent: movie });
    await until(() => h.sent.length === 1);
    h.ack(h.sent[0], { error: 'Wait until the TV movie is ready, then select the SRT again.' });
    assert.equal(h.relay.getStatus().autoSubtitles.tracks[0].state, 'waiting');
    await until(() => h.sent.length === 2);
    assert.equal(h.sent[1].key, 'emb:5');
    assert.notEqual(h.sent[1].id, h.sent[0].id, 'the TV caches acks by id, so a retry needs a new one');
    h.ack(h.sent[1], { cueCount: 2 });
    await until(() => h.sent.length === 3);
    assert.equal(h.sent[2].key, 'emb:6');
});

test('retries stop after the window; parse errors are not retried', async t => {
    const h = autoSetup(t, { autoRetryWindowMs: 40 });
    h.relay.receive(h.socket, { intent: movie });
    await until(() => h.sent.length === 1);
    h.ack(h.sent[0], { error: 'No valid subtitle cues found in this SRT.' });
    await until(() => h.sent.length === 2);
    assert.equal(h.sent[1].key, 'emb:6');
    const deadline = Date.now() + 2000;
    while (h.relay.getStatus().autoSubtitles.tracks[1].state !== 'failed' && Date.now() < deadline) {
        h.ack(h.sent[h.sent.length - 1], { error: 'Open a movie on the TV first.' });
        await pause(15);
    }
    const tracks = h.relay.getStatus().autoSubtitles.tracks;
    assert.equal(tracks[0].state, 'failed');
    assert.match(tracks[0].error, /No valid/);
    assert.equal(tracks[1].state, 'failed');
});

test('changing movie cancels the queue and collects the new movie', async t => {
    const h = autoSetup(t, { tracks: file => file === 'next.mkv' ? [TRACKS[2]] : TRACKS });
    h.relay.receive(h.socket, { intent: movie });
    await until(() => h.sent.length === 1);
    h.relay.receive(h.socket, { intent: { ...movie, mediaId: 'movie-2', file: 'next.mkv' } });
    h.ack(h.sent[0], { cueCount: 2 }); // late ack for the old movie is ignored
    await until(() => h.sent.length === 2);
    assert.deepEqual(h.asked, ['movie.mkv', 'next.mkv']);
    assert.deepEqual([h.sent[1].key, h.sent[1].mediaId], ['side:movie.hin.srt', 'movie-2']);
    h.ack(h.sent[1], { cueCount: 2 });
    await pause(20);
    assert.equal(h.sent.length, 2, 'nothing from the old movie is sent');
    assert.deepEqual(h.relay.getStatus().autoSubtitles.tracks.map(track => track.key), ['side:movie.hin.srt']);
    h.relay.receive(h.socket, { intent: { ...movie, mediaId: 'movie-2', state: 'stopped' } });
    assert.equal(h.relay.getStatus().autoSubtitles.state, 'idle');
});

test('collection that resolves after the movie changed is dropped', async t => {
    const releases = [];
    const h = autoSetup(t, { autoTracks: () => new Promise(resolve => releases.push(resolve)) });
    h.relay.receive(h.socket, { intent: movie });
    await until(() => releases.length === 1);
    assert.equal(h.relay.getStatus().autoSubtitles.state, 'collecting');
    h.relay.receive(h.socket, { intent: { ...movie, mediaId: 'movie-2' } });
    releases[0](TRACKS);
    await pause(20);
    assert.equal(h.sent.length, 0);
});

test('manual sends and delay changes go ahead of the automatic queue', async t => {
    const h = autoSetup(t);
    h.relay.receive(h.socket, { intent: movie });
    await until(() => h.sent.length === 1);
    const transfer = h.relay.sendBytes('mine.srt', Buffer.from(SRT));
    assert.equal(h.sent.length, 2);
    const manual = h.sent[1];
    assert.deepEqual([manual.key, manual.select, manual.name, manual.label], ['manual', true, 'mine.srt', 'PC: mine.srt']);
    h.ack(h.sent[0], { cueCount: 2 }); // the preempted automatic message is ignored
    h.ack(manual, { cueCount: 2 });
    assert.deepEqual(await transfer, { name: 'mine.srt', cueCount: 2 });
    await until(() => h.sent.length === 3);
    assert.equal(h.sent[2].key, 'emb:5', 'the preempted track is sent again');
    const delay = h.relay.setDelay(1.5);
    assert.equal(h.sent[3].type, 'subtitle_delay');
    h.ack(h.sent[3], { delaySeconds: 1.5 });
    assert.deepEqual(await delay, { delaySeconds: 1.5 });
    await until(() => h.sent.length === 5);
    assert.equal(h.sent[4].key, 'emb:5');
    h.ack(h.sent[4], { cueCount: 2 });
    assert.equal(h.relay.getStatus().delaySeconds, 1.5, 'automatic tracks keep the confirmed delay');
});

test('a reconnecting TV gets its tracks again; failing collection is reported', async t => {
    const h = autoSetup(t);
    h.relay.receive(h.socket, { intent: movie });
    await until(() => h.sent.length === 1);
    const again = { readyState: 1, send: data => h.sent.push(JSON.parse(data)) };
    h.relay.detach(h.socket);
    h.relay.attach(again);
    h.relay.receive(again, CLIENT_INFO);
    h.relay.receive(again, { intent: movie });
    await until(() => h.sent.length === 2);
    assert.equal(h.sent[1].key, 'emb:5');
    assert.deepEqual(h.asked, ['movie.mkv', 'movie.mkv']);

    const failing = createTvSubtitleRelay({ autoTracks: () => Promise.reject(new Error('ffprobe missing')) });
    t.after(() => failing.close());
    failing.attach(again); failing.receive(again, CLIENT_INFO); failing.receive(again, { intent: { ...movie, mediaId: 'x' } });
    await until(() => failing.getStatus().autoSubtitles.state === 'failed');
    assert.equal(failing.getStatus().autoSubtitles.error, 'ffprobe missing');
});

test('an older TV app that never announces keyed tracks gets no automatic subtitles', async t => {
    const asked = [];
    const relay = createTvSubtitleRelay({ autoTracks: file => { asked.push(file); return Promise.resolve(TRACKS); } });
    t.after(() => relay.close());
    const sent = [];
    const socket = { readyState: 1, send: data => sent.push(JSON.parse(data)) };
    relay.attach(socket);
    relay.receive(socket, { intent: movie });
    await pause(20);
    assert.deepEqual(asked, []);
    assert.equal(sent.length, 0);
    // An announcement after the movie is known starts the tracks for it.
    relay.receive(socket, CLIENT_INFO);
    await until(() => sent.length === 1);
    assert.equal(sent[0].select, false);
    assert.deepEqual(asked, ['movie.mkv']);
});

test('the confirmed subtitle delay survives a reconnect to the same movie, and resets for a new one', async t => {
    const h = setup(t);
    const delay = h.relay.setDelay(2);
    await until(() => h.sent.length);
    h.relay.receive(h.socket, { type: 'subtitle_ack', id: h.sent[0].id });
    assert.deepEqual(await delay, { delaySeconds: 2 });

    // Wi-Fi drops; the TV keeps its delay and replays the same movie.
    const again = { readyState: 1, send: data => h.sent.push(JSON.parse(data)) };
    h.relay.detach(h.socket);
    assert.equal(h.relay.getStatus().movie, null);
    h.relay.attach(again);
    h.relay.receive(again, { intent: movie });
    assert.equal(h.relay.getStatus().delaySeconds, 2);

    // A new movie on the TV starts untimed.
    h.relay.receive(again, { intent: { ...movie, mediaId: 'movie-2', file: 'next.mkv' } });
    assert.equal(h.relay.getStatus().delaySeconds, 0);
});
