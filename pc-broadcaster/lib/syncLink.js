'use strict';

const os = require('os');

const OPEN = 1;
// Pings carry one byte. Under Electron 43's Node (24.23) a frame with an
// empty payload closed the socket, which dropped the TV every 5 s in the
// desktop app. The TV answers any ping by itself, with the same byte.
const PING_PAYLOAD = Buffer.from('k');

/* GET /ckast/hello lets the TV find this laptop by scanning its subnet. */
function registerDiscovery(app, { name = os.hostname(), port = 8080 } = {}) {
    app.get('/ckast/hello', (req, res) => {
        res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.json({ app: 'ckast', name, port });
    });
}

/* Keeps the TV's /sync socket provably alive in both directions:
 * - an application-level {type:'heartbeat'} lets the TV detect a dead link;
 * - a protocol ping lets the laptop drop a TV that vanished without a close. */
function startSyncHeartbeat(ws, { intervalMs = 2000, pingIntervalMs = 5000 } = {}) {
    let stopped = false;
    let pongSincePing = true;
    const message = JSON.stringify({ type: 'heartbeat' });

    const onPong = () => { pongSincePing = true; };

    const heartbeatTimer = setInterval(() => {
        if (ws.readyState !== OPEN) return;
        try { ws.send(message, () => {}); } catch (_) { /* close handler cleans up */ }
    }, intervalMs);

    const pingTimer = setInterval(() => {
        if (ws.readyState !== OPEN) return;
        if (!pongSincePing) {
            try { ws.terminate(); } catch (_) { /* already gone */ }
            stop();
            return;
        }
        pongSincePing = false;
        try { ws.ping(PING_PAYLOAD); } catch (_) { /* next tick terminates */ }
    }, pingIntervalMs);

    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
    if (typeof pingTimer.unref === 'function') pingTimer.unref();

    function stop() {
        if (stopped) return;
        stopped = true;
        clearInterval(heartbeatTimer);
        clearInterval(pingTimer);
        ws.removeListener('pong', onPong);
        ws.removeListener('close', stop);
    }

    ws.on('pong', onPong);
    ws.on('close', stop);
    return stop;
}

module.exports = { registerDiscovery, startSyncHeartbeat, PING_PAYLOAD };
