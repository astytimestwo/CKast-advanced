const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createPlaybackIntentReceiver } = require('../lib/playbackIntent');

test('volume is cached before open, applied before play, retries failure and ignores stale updates', async () => {
    const calls = []; let loaded = false, fail = false;
    const player = { getStatus: () => ({ loaded }),
        stop: async () => { loaded = false; }, open: async () => { loaded = true; },
        pause: async () => {}, seek: async () => {}, setSpeed: async () => {},
        play: async () => calls.push('play'),
        setMute: async value => calls.push(['mute', value]),
        setVolume: async value => { if (fail) { fail = false; throw Error('temporary'); } calls.push(['volume', value]); }
    };
    const receiver = createPlaybackIntentReceiver({ player, findLocalMatchingFile: () => 'movie' });
    const volume = { clientId: 'tv', revision: 1, level: 25, muted: true };
    receiver.receiveVolume(volume); await receiver.whenIdle(); assert.equal(calls.length, 0);
    receiver.receive({ clientId: 'tv', revision: 1, state: 'playing', position: 0, file: 'movie' });
    await receiver.whenIdle(); assert.deepEqual(calls, [['mute', true], ['volume', 25], 'play']);
    calls.length = 0;
    const next = { ...volume, revision: 2, level: 30, muted: false };
    fail = true; receiver.receiveVolume(next); await receiver.whenIdle();
    receiver.receiveVolume(next); await receiver.whenIdle();
    assert.deepEqual(calls, [['volume', 30], ['mute', false]]);
    calls.length = 0; receiver.receiveVolume(volume); receiver.receiveVolume(next); await receiver.whenIdle();
    assert.equal(calls.length, 0);
    assert.equal(receiver.receiveVolume({ ...next, revision: 3, level: 101 }), false);
    assert.equal(receiver.receiveVolume({ ...next, clientId: 'other' }), false);
    receiver.receive({ clientId: 'tv', revision: 2, state: 'stopped', position: 0 });
    await receiver.whenIdle();
    receiver.receive({ clientId: 'tv', revision: 3, state: 'playing', position: 0, file: 'movie' });
    await receiver.whenIdle();
    assert.deepEqual(calls, [['volume', 30], ['mute', false], 'play']);
    receiver.close(); assert.equal(receiver.receiveVolume(next), false);
});

test('TV reads volume and mute, repeats latest state, and resends on reconnect without writing TV volume', () => {
    let level = 42, muted = false, listener, poll;
    const sockets = [];
    class Socket { constructor() { this.readyState = 1; this.sent = []; sockets.push(this); } send(data) { this.sent.push(JSON.parse(data)); } close() {} }
    const ctx = vm.createContext({ Date, Math, JSON, WebSocket: Socket,
        tizen: { tvaudiocontrol: { getVolume: () => level, isMute: () => muted, setVolumeChangeListener: fn => { listener = fn; } } },
        document: { getElementById: () => null }, localStorage: { getItem: () => '127.0.0.1' },
        setInterval: fn => { poll = fn; }, setTimeout: () => 1, clearTimeout() {}
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/ckast-sync.js'), 'utf8'), ctx);
    ctx.CkastSync.init(); sockets[0].onopen();
    assert.equal(sockets[0].sent[0].volume.level, 42);
    muted = true; poll(); assert.equal(sockets[0].sent.at(-1).volume.muted, true);
    level = 0; listener(); const revision = sockets[0].sent.at(-1).volume.revision;
    poll(); assert.equal(sockets[0].sent.at(-1).volume.revision, revision);
    ctx.CkastSync.connect(); sockets[1].onopen(); assert.equal(sockets[1].sent[0].volume.level, 0);
    level = NaN; const count = sockets[1].sent.length; poll(); assert.equal(sockets[1].sent.length, count);
});
