const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/ckast-sync.js'), 'utf8');

/* ckast-sync.js in a VM with a fake clock, WebSocket, XHR, localStorage and UI. */
function harness({ savedIp = '', tvIp = '192.168.1.50', laptops = {}, systeminfo = null } = {}) {
    let now = 1000000, nextId = 0;
    const timers = new Map();
    function schedule(fn, ms, interval) {
        const id = ++nextId;
        timers.set(id, { fn, at: now + Math.max(0, ms || 0), interval: interval ? Math.max(1, ms) : 0 });
        return id;
    }
    function advance(ms) {
        const target = now + ms;
        for (;;) {
            let dueId = null, due = null;
            for (const [id, timer] of timers) if (timer.at <= target && (!due || timer.at < due.at)) { dueId = id; due = timer; }
            if (!due) break;
            now = due.at;
            if (due.interval) due.at += due.interval; else timers.delete(dueId);
            due.fn();
        }
        now = target;
    }

    const storage = savedIp ? { ckast_pc_audio_ip: savedIp } : {};
    const toasts = [], sockets = [], requests = [];
    let inFlight = 0, maxInFlight = 0;
    const input = { value: '' };

    class FakeWebSocket {
        constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; sockets.push(this); }
        send(data) { this.sent.push(JSON.parse(data)); }
        close() { this.closed = true; this.readyState = 3; }
        open() { this.readyState = 1; this.onopen(); }
        fail() { this.readyState = 3; this.onclose(); }
        receive(message) { this.onmessage({ data: JSON.stringify(message) }); }
    }

    class FakeXHR {
        constructor() { this.readyState = 0; this.status = 0; this.responseText = ''; this.timeout = 0; this.done = false; }
        open(method, url) { this.method = method; this.url = url; this.ip = /^http:\/\/([^:]+):8080\/ckast\/hello$/.exec(url)[1]; }
        send() {
            requests.push(this);
            inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
            const body = laptops[this.ip];
            if (body) schedule(() => this.finish(200, JSON.stringify(body)), 30);
            else if (this.timeout) schedule(() => { if (this.settle()) this.ontimeout && this.ontimeout(); }, this.timeout);
        }
        settle() { if (this.done) return false; this.done = true; inFlight--; return true; }
        finish(status, text) {
            if (!this.settle()) return;
            this.readyState = 4; this.status = status; this.responseText = text;
            this.onreadystatechange();
        }
        abort() { if (this.settle()) { this.readyState = 4; this.status = 0; this.onreadystatechange(); } }
    }

    const ctx = vm.createContext({
        JSON, Math, Date: { now: () => now },
        WebSocket: FakeWebSocket, XMLHttpRequest: FakeXHR,
        localStorage: { getItem: key => storage[key], setItem: (key, value) => { storage[key] = value; } },
        document: { getElementById: id => (id === 'ckast-pc-ip' ? input : null) },
        UI: { toast: message => toasts.push(message) },
        webapis: { network: { getIp: () => tvIp } },
        setTimeout: (fn, ms) => schedule(fn, ms, false),
        clearTimeout: id => { timers.delete(id); },
        setInterval: (fn, ms) => schedule(fn, ms, true),
        tizen: systeminfo ? { systeminfo: { getPropertyValue(name, ok, fail) {
            if (systeminfo[name]) ok({ ipAddress: systeminfo[name] }); else fail(new Error('unsupported'));
        } } } : undefined
    });
    vm.runInContext(SOURCE, ctx);
    return {
        client: ctx.CkastSync, storage, toasts, sockets, requests, input, advance,
        get maxInFlight() { return maxInFlight; },
        last: () => sockets.at(-1),
        heartbeatFor(ms) { for (let t = 0; t < ms; t += 2000) { advance(2000); sockets.at(-1).receive({ type: 'heartbeat' }); } }
    };
}

test('with no saved IP the TV scans its /24, saves the laptop IP and connects', () => {
    const h = harness({ laptops: { '192.168.1.23': { app: 'ckast', name: 'laptop', port: 8080 } } });
    h.client.init();
    assert.equal(h.sockets.length, 0, 'no socket before the laptop is found');
    assert.ok(h.requests.length >= 24 && h.requests.length <= 32, `~24-32 probes in flight, got ${h.requests.length}`);
    h.advance(5000);
    assert.ok(h.maxInFlight <= 32);
    assert.ok(!h.requests.some(r => r.ip === '192.168.1.50'), 'the TV never probes itself');
    assert.ok(h.requests.every(r => r.timeout === 1200));
    assert.equal(h.storage.ckast_pc_audio_ip, '192.168.1.23');
    assert.equal(h.input.value, '192.168.1.23');
    assert.equal(h.sockets.length, 1);
    assert.equal(h.last().url, 'ws://192.168.1.23:8080/sync');
    h.last().open();
    assert.deepEqual(h.toasts, ['Connected to laptop audio']);
    assert.equal(h.client.isConnected(), true);
    assert.equal(h.client.getSavedIp(), '192.168.1.23');
});

test('a non-CKast server on the subnet is ignored', () => {
    const h = harness({ laptops: { '192.168.1.5': { app: 'router' }, '192.168.1.200': { app: 'ckast' } } });
    h.client.init();
    h.advance(15000);
    assert.equal(h.storage.ckast_pc_audio_ip, '192.168.1.200');
});

test('two failed tries of the saved IP start a scan that probes the saved IP first', () => {
    const h = harness({ savedIp: '192.168.1.10', laptops: { '192.168.1.77': { app: 'ckast' } } });
    h.client.init();
    assert.equal(h.last().url, 'ws://192.168.1.10:8080/sync');
    h.last().fail();
    assert.equal(h.requests.length, 0, 'one failure only retries');
    h.advance(2999); assert.equal(h.sockets.length, 1);
    h.advance(1); assert.equal(h.sockets.length, 2, 'saved IP retried after 3 s');
    h.last().fail();
    assert.equal(h.requests[0].ip, '192.168.1.10', 'saved IP is probed first');
    h.advance(10000);
    assert.equal(h.storage.ckast_pc_audio_ip, '192.168.1.77');
    assert.equal(h.last().url, 'ws://192.168.1.77:8080/sync');
});

test('while the laptop is off the saved IP is retried every few seconds and rescans are 30 s apart', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init();
    const scanStarts = [];
    let seen = 0;
    for (let t = 0; t < 120000; t += 100) {
        const socket = h.last();
        if (socket.readyState === 0 && !socket.closed && socket.onclose) socket.fail();
        if (h.requests.length > seen && (seen === 0 || h.requests[seen].ip === '192.168.1.10')) scanStarts.push(t);
        seen = h.requests.length;
        h.advance(100);
    }
    assert.ok(scanStarts.length >= 3 && scanStarts.length <= 5, `scans: ${scanStarts}`);
    for (let i = 1; i < scanStarts.length; i++) assert.ok(scanStarts[i] - scanStarts[i - 1] >= 30000);
    assert.ok(h.sockets.length >= 20, `saved IP retried regularly, got ${h.sockets.length} tries`);
    assert.deepEqual(h.toasts, []);
});

test('a WebSocket stuck in CONNECTING is abandoned after 5 s', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init();
    const stuck = h.last();
    h.advance(4999);
    assert.equal(stuck.closed, false); assert.equal(h.sockets.length, 1);
    h.advance(1);
    assert.equal(stuck.closed, true);
    assert.equal(h.sockets.length, 2, 'a slow attempt is followed by the next try at once');
    assert.equal(h.client.isConnected(), false);
});

test('a silent connection is closed after 7 s and reconnected, with lost/back toasts', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    h.heartbeatFor(30000);
    assert.equal(h.sockets.length, 1, 'heartbeats keep the link up');
    assert.equal(h.client.isConnected(), true);
    const dead = h.last();
    h.advance(6000);
    assert.equal(dead.closed, false);
    h.advance(2000);
    assert.equal(dead.closed, true);
    assert.equal(h.sockets.length, 2, 'reconnects immediately');
    assert.equal(h.client.isConnected(), false);
    dead.fail(); // the stale close event must not disturb the new attempt
    assert.equal(h.sockets.length, 2);
    assert.deepEqual(h.toasts, ['Connected to laptop audio'], 'no toast until the drop lasts 5 s');
    h.advance(5000);
    assert.deepEqual(h.toasts, ['Connected to laptop audio', 'Laptop audio lost — reconnecting…']);
    h.last().open();
    assert.deepEqual(h.toasts, ['Connected to laptop audio', 'Laptop audio lost — reconnecting…', 'Laptop audio back']);
});

test('a dropped socket toasts once after 5 s, keeps retrying, and announces the return', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    h.last().fail();
    assert.equal(h.sockets.length, 2);
    h.last().fail(); h.advance(3000); h.last().fail();
    assert.deepEqual(h.toasts, ['Connected to laptop audio']);
    assert.ok(h.requests.length > 0, 'two failures start a scan');
    const triesBeforeScanEnds = h.sockets.length;
    h.advance(15000); // the scan finds nothing, then the saved IP is tried again
    assert.deepEqual(h.toasts, ['Connected to laptop audio', 'Laptop audio lost — reconnecting…']);
    assert.ok(h.sockets.length > triesBeforeScanEnds);
    assert.equal(h.last().readyState, 0);
    h.last().open();
    assert.equal(h.toasts.at(-1), 'Laptop audio back');
    assert.equal(h.toasts.length, 3);
});

test('a short blip that heals within 5 s shows no toast at all', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    h.last().fail();
    h.advance(2000);
    h.last().open();
    h.advance(10000);
    assert.deepEqual(h.toasts, ['Connected to laptop audio']);
});

test('repeated long drops toast at most once every 2 minutes', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    const longDrop = () => { h.last().fail(); h.advance(6000); h.last().open(); };
    longDrop();
    assert.deepEqual(h.toasts.slice(1), ['Laptop audio lost — reconnecting…', 'Laptop audio back']);
    h.heartbeatFor(30000);
    longDrop();
    assert.equal(h.toasts.length, 3, 'a second drop within 2 min stays quiet, and so does its return');
    h.heartbeatFor(120000);
    longDrop();
    assert.deepEqual(h.toasts.slice(3), ['Laptop audio lost — reconnecting…', 'Laptop audio back']);
});

test('the TV never scans while connected', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    h.heartbeatFor(120000);
    assert.equal(h.requests.length, 0);
    assert.equal(h.sockets.length, 1);
});

test('manual Save & Connect overrides discovery and cancels a running scan', () => {
    const h = harness({ laptops: { '192.168.1.99': { app: 'ckast' } } });
    h.client.init();
    assert.ok(h.requests.length > 0);
    h.client.setPcIp('10.0.0.5');
    assert.equal(h.last().url, 'ws://10.0.0.5:8080/sync');
    h.advance(1000);
    assert.equal(h.storage.ckast_pc_audio_ip, '10.0.0.5', 'scan results are discarded after a manual IP');
    assert.equal(h.sockets.length, 1);
});

test('without webapis the TV IP comes from tizen.systeminfo (Wi-Fi, then Ethernet)', () => {
    const h = harness({ tvIp: '', systeminfo: { ETHERNET_NETWORK: '172.16.4.20' }, laptops: { '172.16.4.9': { app: 'ckast' } } });
    h.client.init();
    assert.ok(h.requests.every(r => r.ip.startsWith('172.16.4.')));
    h.advance(5000);
    assert.equal(h.storage.ckast_pc_audio_ip, '172.16.4.9');
});

test('with no TV IP available the saved IP subnet is scanned', () => {
    const h = harness({ savedIp: '10.1.2.3', tvIp: '0.0.0.0', laptops: { '10.1.2.9': { app: 'ckast' } } });
    h.client.init(); h.last().fail(); h.advance(3000); h.last().fail();
    h.advance(5000);
    assert.equal(h.storage.ckast_pc_audio_ip, '10.1.2.9');
});

test('heartbeat messages are not treated as playback replies', () => {
    const h = harness({ savedIp: '192.168.1.10' });
    h.client.init(); h.last().open();
    h.client.sendEvent({ type: 'open', file: 'movie.mkv' });
    const status = h.client.getStatus();
    h.last().receive({ type: 'heartbeat' });
    assert.equal(h.client.getStatus(), status);
});
