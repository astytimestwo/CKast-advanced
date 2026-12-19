const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const express = require('express');
const { registerDiscovery, startSyncHeartbeat } = require('../lib/syncLink');

class FakeSocket extends EventEmitter {
    constructor() { super(); this.readyState = 1; this.sent = []; this.pings = 0; this.pingData = []; this.terminated = false; }
    send(data, callback) { this.sent.push(JSON.parse(data)); if (callback) callback(); }
    ping(data) { this.pings++; this.pingData.push(data); }
    terminate() { this.terminated = true; this.readyState = 3; this.emit('close'); }
}

test('GET /ckast/hello identifies the laptop to a scanning TV', async t => {
    const app = express();
    registerDiscovery(app, { name: 'living-room-laptop', port: 8080 });
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await new Promise(resolve => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/ckast/hello`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { app: 'ckast', name: 'living-room-laptop', port: 8080 });
});

test('discovery defaults to the hostname and port 8080', async t => {
    const app = express();
    registerDiscovery(app);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await new Promise(resolve => server.once('listening', resolve));
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/ckast/hello`)).json();
    assert.equal(body.name, require('node:os').hostname());
    assert.equal(body.port, 8080);
});

test('heartbeat is sent every 2 s only while open and stops on close', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const ws = new FakeSocket();
    startSyncHeartbeat(ws);
    t.mock.timers.tick(1999); assert.equal(ws.sent.length, 0);
    t.mock.timers.tick(1); assert.deepEqual(ws.sent, [{ type: 'heartbeat' }]);
    t.mock.timers.tick(2000); assert.equal(ws.sent.length, 2);
    ws.readyState = 0; t.mock.timers.tick(2000); assert.equal(ws.sent.length, 2);
    ws.readyState = 1; ws.send = () => { throw new Error('socket gone'); };
    assert.doesNotThrow(() => t.mock.timers.tick(2000));
    ws.send = FakeSocket.prototype.send;
    const pings = ws.pings;
    ws.emit('close');
    t.mock.timers.tick(20000); assert.equal(ws.sent.length, 2); assert.equal(ws.pings, pings);
    assert.equal(ws.listenerCount('pong'), 0); assert.equal(ws.listenerCount('close'), 0);
});

test('a TV that answers pings stays connected; a missing pong terminates the socket', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const ws = new FakeSocket();
    const stop = startSyncHeartbeat(ws, { intervalMs: 2000, pingIntervalMs: 5000 });
    t.mock.timers.tick(5000); assert.equal(ws.pings, 1);
    ws.emit('pong');
    t.mock.timers.tick(5000); assert.equal(ws.pings, 2); assert.equal(ws.terminated, false);
    t.mock.timers.tick(5000); assert.equal(ws.terminated, true);
    const sent = ws.sent.length;
    t.mock.timers.tick(20000); assert.equal(ws.sent.length, sent); assert.equal(ws.pings, 2);
    assert.doesNotThrow(stop);
});

test('stop() cancels both timers', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const ws = new FakeSocket();
    const stop = startSyncHeartbeat(ws);
    stop();
    t.mock.timers.tick(30000);
    assert.equal(ws.sent.length, 0); assert.equal(ws.pings, 0); assert.equal(ws.terminated, false);
});

test('heartbeat pings carry a payload, so no empty frame is ever written', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const ws = new FakeSocket();
    const stop = startSyncHeartbeat(ws, { intervalMs: 2000, pingIntervalMs: 5000 });
    t.mock.timers.tick(5000);
    assert.equal(ws.pings, 1);
    assert.ok(Buffer.isBuffer(ws.pingData[0]) && ws.pingData[0].length > 0);
    stop();
});
