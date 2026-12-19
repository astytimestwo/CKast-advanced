// The read-only status the desktop app shows, read from the real service:
// a fake TV talks to /sync and the speed-test routes like the real one does.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { once } = require('node:events');

const library = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-status-'));
const otherLibrary = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-status-other-'));
fs.mkdirSync(path.join(library, 'a'));
fs.mkdirSync(path.join(library, 'b'));
fs.writeFileSync(path.join(library, 'a', 'Twin.Peaks.Film.mkv'), '');
fs.writeFileSync(path.join(library, 'b', 'Twin.Peaks.Film.mkv'), '');
fs.writeFileSync(path.join(otherLibrary, 'Elsewhere.mkv'), '');
process.env.CKAST_MEDIA_DIR = library;

const WebSocket = require('ws');
const { startNetworkServer, shutdown, actions } = require('../server');

async function waitFor(check, label) {
    for (let i = 0; i < 200; i++) {
        const status = await actions.getStatus();
        if (check(status)) return status;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Timed out waiting for ' + label);
}

test('the desktop status follows a TV over /sync, explains a missing movie and the speed test', async (t) => {
    const server = await startNetworkServer(0, '127.0.0.1');
    t.after(async () => {
        await shutdown('test');
        fs.rmSync(library, { recursive: true, force: true });
        fs.rmSync(otherLibrary, { recursive: true, force: true });
    });
    const base = 'http://127.0.0.1:' + server.address().port;

    let status = await actions.getStatus();
    assert.equal(status.syncLink.state, 'waiting');
    assert.equal(status.mediaRoot, path.resolve(library));
    assert.equal(status.speedTest.testing, false);

    const socket = new WebSocket(base.replace('http', 'ws') + '/sync');
    const replies = [];
    socket.on('message', (data) => replies.push(JSON.parse(data)));
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'client_info', features: ['pc-subtitle-tracks'] }));
    const intent = { clientId: 'tv-test', revision: 1, state: 'paused', file: 'Nowhere.2020.mkv', mediaId: 'tv-test:1', position: 0, buffering: false };
    socket.send(JSON.stringify({ type: 'open', file: intent.file, intent }));

    status = await waitFor((s) => s.syncLink.laptop && s.syncLink.laptop.state === 'missing', 'missing movie');
    assert.equal(status.syncLink.state, 'connected');
    assert.equal(status.syncLink.tvApp.sendsSubtitleTracks, true);
    assert.equal(status.syncLink.movie.name, 'Nowhere.2020.mkv');
    assert.deepEqual(status.syncLink.laptop.explanation, { reason: 'none', candidates: [] });
    for (let i = 0; i < 200 && !replies.some((reply) => reply.type === 'intent_error'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(replies.some((reply) => reply.type === 'intent_error' && /No matching PC file/.test(reply.error)));
    assert.equal(status.tvSubtitles.movie, 'Nowhere.2020.mkv');
    assert.equal(status.tvSubtitles.laptopFindings, null);

    const twin = { ...intent, revision: 2, file: 'Twin.Peaks.Film.mkv', mediaId: 'tv-test:2' };
    socket.send(JSON.stringify({ type: 'open', file: twin.file, intent: twin }));
    status = await waitFor((s) => s.syncLink.movie && s.syncLink.movie.mediaId === 'tv-test:2' &&
        s.syncLink.laptop.state === 'missing', 'ambiguous movie');
    assert.equal(status.syncLink.laptop.explanation.reason, 'ambiguous');
    assert.deepEqual(status.syncLink.laptop.explanation.candidates.map((file) => path.relative(library, file)).sort(),
        [path.join('a', 'Twin.Peaks.Film.mkv'), path.join('b', 'Twin.Peaks.Film.mkv')]);

    // The speed test page and its result, as the TV browser sends them.
    assert.equal((await fetch(base + '/speedtest')).status, 200);
    assert.equal((await actions.getStatus()).speedTest.testing, true);
    const posted = await fetch(base + '/speedtest/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ single: 31.4, multi: 48.2 })
    });
    assert.equal(posted.status, 204);
    status = await actions.getStatus();
    assert.equal(status.speedTest.testing, false);
    assert.equal(status.speedTest.result.singleMbps, 31.4);
    assert.equal(status.speedTest.result.multiMbps, 48.2);

    // Choosing another movie folder moves matching and the TV's Laptop source.
    assert.deepEqual(actions.setMediaRoot(otherLibrary), { mediaRoot: path.resolve(otherLibrary) });
    const listing = await fetch(base + '/library/list').then((response) => response.json());
    assert.deepEqual(listing.entries.map((entry) => entry.name), ['Elsewhere.mkv']);
    assert.equal((await actions.getStatus()).mediaRoot, path.resolve(otherLibrary));
    assert.throws(() => actions.setMediaRoot('  '), /Choose a movie folder/);

    socket.close();
    status = await waitFor((s) => s.syncLink.state === 'reconnecting', 'reconnecting');
    assert.equal(status.syncLink.movie.name, 'Twin.Peaks.Film.mkv');
});

test('the lip-sync and subtitle-delay actions report clear errors without a movie', async () => {
    await assert.rejects(actions.nudgeAudioDelay({ deltaSeconds: 0.01 }), /MPV is not running/);
    await assert.rejects(actions.setTvSubtitleDelay({ delaySeconds: 1 }), /Connect the TV and open a movie first/);
    await assert.rejects(actions.setTvSubtitleDelay({ delaySeconds: 61 }), /between -60 and 60/);
});
