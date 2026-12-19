const assert = require('node:assert');
const test = require('node:test');

const { createSyncStatus, RECONNECT_WINDOW_MS } = require('../lib/syncStatus');

function clock(start = 1000000) {
    let time = start;
    const now = () => time;
    now.advance = (ms) => { time += ms; };
    return now;
}

const tv = { readyState: 1 };
const request = { socket: { remoteAddress: '::ffff:192.168.1.40' } };
const intent = (revision, extra = {}) => ({
    clientId: 'tv-1', revision, state: 'playing', file: 'Salt.and.Tide.2023.1080p.mkv',
    mediaId: 'tv-1:1', position: 120, buffering: false, ...extra
});

test('the link reads waiting, connected, reconnecting and waiting again', () => {
    const now = clock();
    const status = createSyncStatus({ now });
    assert.equal(status.getStatus().state, 'waiting');
    assert.equal(status.getStatus().everConnected, false);

    status.attach(tv, request);
    let link = status.getStatus();
    assert.equal(link.state, 'connected');
    assert.equal(link.remoteAddress, '192.168.1.40');
    assert.equal(link.everConnected, true);

    status.detach({}); // a socket that is not the current one changes nothing
    assert.equal(status.getStatus().state, 'connected');

    status.detach(tv);
    link = status.getStatus();
    assert.equal(link.state, 'reconnecting');
    assert.equal(link.droppedAt, now());

    now.advance(RECONNECT_WINDOW_MS + 1);
    assert.equal(status.getStatus().state, 'waiting');
});

test('a TV gone past the reconnect window shows no movie; it comes back when the TV does', () => {
    const now = clock();
    const status = createSyncStatus({ now });
    status.attach(tv, request);
    status.observe(tv, { type: 'play', intent: intent(1) });
    status.observeReply(tv, { type: 'intent_ack', clientId: 'tv-1', revision: 1 });
    status.detach(tv);
    assert.equal(status.getStatus().movie.name, 'Salt.and.Tide.2023.1080p.mkv');
    now.advance(RECONNECT_WINDOW_MS + 1);
    assert.equal(status.getStatus().movie, null);
    assert.equal(status.getStatus().laptop, null);
    const again = { readyState: 1 };
    status.attach(again, request);
    status.observe(again, { type: 'sync_state', intent: intent(1) });
    assert.equal(status.getStatus().movie.name, 'Salt.and.Tide.2023.1080p.mkv');
    assert.equal(status.getStatus().laptop.state, 'found');
});

test('the latest intent names the movie; older revisions and other sockets are ignored', () => {
    const now = clock();
    const status = createSyncStatus({ now });
    status.attach(tv, request);
    status.observe(tv, { type: 'client_info', features: ['pc-subtitle-tracks', 42] });
    status.observe(tv, { type: 'sync_state', currentTime: 120, playbackState: 'playing', intent: intent(3) });
    status.observe(tv, { type: 'seek_done', intent: intent(2, { position: 10 }) });
    status.observe({}, { type: 'pause', intent: intent(9, { state: 'paused' }) });

    const link = status.getStatus();
    assert.deepEqual(link.tvApp, { features: ['pc-subtitle-tracks'], sendsSubtitleTracks: true });
    assert.equal(link.movie.name, 'Salt.and.Tide.2023.1080p.mkv');
    assert.equal(link.movie.state, 'playing');
    assert.equal(link.movie.position, 120);
    assert.equal(link.movie.positionAt, now());
    assert.equal(link.movie.revision, 3);
    assert.deepEqual(link.telemetry, { currentTime: 120, state: 'PLAYING', at: now() });
    assert.deepEqual(link.laptop, { state: 'pending', error: null, at: null });

    status.observe(tv, { type: 'stop', intent: intent(4, { state: 'stopped' }) });
    assert.equal(status.getStatus().movie, null);
    assert.equal(status.getStatus().laptop, null);
});

test('intent replies tell whether the laptop found the movie', () => {
    const status = createSyncStatus({ now: clock() });
    status.attach(tv, request);
    status.observe(tv, { type: 'open', intent: intent(1, { state: 'paused', position: 0 }) });

    status.observeReply(tv, { type: 'intent_error', clientId: 'tv-1', revision: 1, error: 'No matching PC file for Salt.and.Tide.2023.1080p.mkv' });
    assert.equal(status.getStatus().laptop.state, 'missing');

    status.observeReply(tv, { type: 'intent_error', clientId: 'tv-1', revision: 1, error: 'MPV is not running. Open a media file first.' });
    assert.equal(status.getStatus().laptop.state, 'failed');
    assert.match(status.getStatus().laptop.error, /MPV is not running/);

    status.observe(tv, { type: 'play', intent: intent(2) });
    status.observeReply(tv, { type: 'intent_ack', clientId: 'tv-1', revision: 2 });
    assert.equal(status.getStatus().laptop.state, 'found');

    // A reply for a revision of another client or an unknown revision is not ours.
    status.observeReply(tv, { type: 'intent_error', clientId: 'tv-2', revision: 2, error: 'No matching PC file for x' });
    status.observeReply(tv, { type: 'intent_error', clientId: 'tv-1', revision: 77, error: 'No matching PC file for x' });
    assert.equal(status.getStatus().laptop.state, 'found');
});

test('a new movie starts over as pending; a reconnect keeps the movie and its answer', () => {
    const status = createSyncStatus({ now: clock() });
    status.attach(tv, request);
    status.observe(tv, { type: 'play', intent: intent(1) });
    status.observeReply(tv, { type: 'intent_ack', clientId: 'tv-1', revision: 1 });
    assert.equal(status.getStatus().laptop.state, 'found');

    status.detach(tv);
    const again = { readyState: 1 };
    status.attach(again, request);
    assert.equal(status.getStatus().movie.mediaId, 'tv-1:1');
    status.observe(again, { type: 'sync_state', intent: intent(1) });
    assert.equal(status.getStatus().laptop.state, 'found');

    status.observe(again, { type: 'open', intent: intent(5, { mediaId: 'tv-1:5', file: 'Northern.Line.2021.mkv', state: 'paused' }) });
    assert.equal(status.getStatus().movie.name, 'Northern.Line.2021.mkv');
    assert.equal(status.getStatus().laptop.state, 'pending');
});
