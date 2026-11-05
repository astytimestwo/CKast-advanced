const test = require('node:test');
const assert = require('node:assert/strict');
const { MpvController } = require('../lib/mpvController');

test('open waits for file-loaded after loadfile acknowledgement', async () => {
    const player = new MpvController();
    player.process = {};
    const commands = [];
    player.command = async command => { commands.push(command[0]); };
    player.refreshCoreProperties = async () => {};
    let done = false;
    const opening = player.open(process.execPath).then(() => { done = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(commands.includes('loadfile'));
    assert.equal(done, false);
    assert.equal(player.state.loaded, false);
    player.handleMessage(JSON.stringify({ event: 'file-loaded' }));
    await opening;
    assert.equal(player.state.loaded, true);
    assert.equal(player.listenerCount('mpv-load-event'), 0);
});

test('fast file-loaded before loadfile reply is not missed', async () => {
    const player = new MpvController(); player.process = {};
    player.command = async command => { if (command[0] === 'loadfile') player.handleMessage('{"event":"file-loaded"}'); };
    player.refreshCoreProperties = async () => {};
    await player.open(process.execPath);
    assert.equal(player.state.loaded, true);
});

test('load errors, cancellation and timeout clear readiness listeners', async () => {
    const player = new MpvController();
    let loading = player.waitForFileLoaded();
    player.handleMessage('{"event":"end-file","reason":"error","file_error":"unreadable"}');
    await assert.rejects(loading.promise, /unreadable/);
    loading = player.waitForFileLoaded();
    player.rejectPending(new Error('MPV stopped'));
    await assert.rejects(loading.promise, /stopped/);
    loading = player.waitForFileLoaded(5);
    await assert.rejects(loading.promise, /timed out/);
    assert.equal(player.listenerCount('mpv-load-event'), 0);
    assert.equal(player.listenerCount('mpv-load-cancel'), 0);
});

test('command rejection identifies the operation without exposing file paths', async () => {
    const player = new MpvController(); player.process = {};
    player.socket = { write(data) { const request = JSON.parse(data); player.handleMessage(JSON.stringify({ request_id: request.request_id, error: 'error running command' })); } };
    await assert.rejects(player.command(['seek', 12, 'absolute+exact']), /MPV seek failed: error running command/);
    await assert.rejects(player.command(['set_property', 'pause', true]), /MPV set_property pause failed/);
});
