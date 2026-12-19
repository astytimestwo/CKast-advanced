// Laptop -> TV network speed test. Open http://<laptop-ip>:8080/speedtest in
// the TV's web browser: it downloads incompressible data for a few seconds
// over one and then four connections and reports the rates to the laptop log.
const crypto = require('node:crypto');

const CHUNK = crypto.randomBytes(1024 * 1024); // incompressible, reused
const MAX_MB = 512;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>CKast speed test</title>
<style>body{background:#111;color:#eee;font:28px sans-serif;margin:60px}h1{font-size:44px}
#out div{margin:14px 0}.big{font-size:64px;color:#7fd17f}</style></head><body>
<h1>CKast laptop &rarr; TV speed test</h1><div id="out">Starting…</div>
<script>
var out = document.getElementById('out');
function line(t, cls) { var d = document.createElement('div'); if (cls) d.className = cls; d.textContent = t; out.appendChild(d); return d; }
function pull(seconds, streams, done) {
  var bytes = 0, start = Date.now(), active = streams, finished = false;
  var status = line(streams + ' connection' + (streams > 1 ? 's' : '') + ': …');
  function end() {
    if (finished) return; finished = true;
    var ms = Date.now() - start, mbps = bytes * 8 / 1e6 / (ms / 1000);
    status.textContent = streams + ' connection' + (streams > 1 ? 's' : '') + ': ' + mbps.toFixed(1) + ' Mbps';
    done(mbps);
  }
  function one() {
    if (finished || Date.now() - start > seconds * 1000) { if (--active === 0) end(); return; }
    var x = new XMLHttpRequest(), seen = 0;
    x.open('GET', '/speedtest/data?mb=16&r=' + Math.random(), true);
    x.responseType = 'arraybuffer';
    x.onprogress = function (e) { bytes += e.loaded - seen; seen = e.loaded;
      status.textContent = streams + ' connection' + (streams > 1 ? 's' : '') + ': ' + (bytes * 8 / 1e6 / ((Date.now() - start) / 1000)).toFixed(1) + ' Mbps…'; };
    x.onload = x.onerror = x.ontimeout = function () { one(); };
    x.send();
  }
  for (var i = 0; i < streams; i++) one();
  setTimeout(end, (seconds + 20) * 1000);
}
out.textContent = '';
pull(12, 1, function (single) {
  pull(12, 4, function (multi) {
    var best = Math.max(single, multi);
    line('Best: ' + best.toFixed(1) + ' Mbps', 'big');
    line(best >= 100 ? 'Enough for 80 Mbps movies.' : best >= 70 ? 'Borderline for 80 Mbps movies.' : 'Too slow for 65–80 Mbps movies.');
    var x = new XMLHttpRequest(); x.open('POST', '/speedtest/result', true);
    x.setRequestHeader('Content-Type', 'application/json');
    x.send(JSON.stringify({ single: single, multi: multi }));
  });
});
</script></body></html>`;

// What the desktop app shows: whether the TV is testing right now and the
// latest result it reported. Only watches the routes; the test is unchanged.
const TEST_WINDOW_MS = 90 * 1000; // the page needs about 25 s; allow a slow start

function createSpeedTestStatus(now = Date.now) {
    let pageOpenedAt = null, pageFrom = '';
    let active = 0, peak = 0, lastDataAt = null;
    let result = null;
    return {
        pageOpened(from) { pageOpenedAt = now(); pageFrom = from; peak = 0; },
        dataStarted() { active += 1; peak = Math.max(peak, active); lastDataAt = now(); },
        dataEnded() { active = Math.max(0, active - 1); lastDataAt = now(); },
        resultReceived(single, multi, from) {
            result = { singleMbps: single, multiMbps: multi, at: now(), from };
            pageOpenedAt = null;
        },
        getStatus() {
            const current = now();
            const testing = active > 0 || (pageOpenedAt !== null && current - pageOpenedAt < TEST_WINDOW_MS &&
                (lastDataAt === null || current - lastDataAt < 30000));
            return {
                testing,
                connections: active,
                multiConnection: testing && peak > 1,
                startedAt: testing ? pageOpenedAt : null,
                from: testing ? pageFrom : '',
                result: result ? { ...result } : null
            };
        }
    };
}

function remoteOf(req) {
    const address = String((req.socket && req.socket.remoteAddress) || '');
    return address.startsWith('::ffff:') ? address.slice(7) : address;
}

function registerSpeedTest(app, { log = () => {}, now = Date.now } = {}) {
    const status = createSpeedTestStatus(now);
    app.get('/speedtest', (req, res) => {
        status.pageOpened(remoteOf(req));
        res.setHeader('Cache-Control', 'no-store');
        res.type('html').send(PAGE);
    });
    app.get('/speedtest/data', (req, res) => {
        const mb = Math.max(1, Math.min(MAX_MB, Number.parseInt(req.query.mb, 10) || 16));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Length', String(mb * CHUNK.length));
        status.dataStarted();
        let sent = 0;
        const write = () => {
            while (sent < mb) {
                sent++;
                if (!res.write(CHUNK)) { res.once('drain', write); return; }
            }
            res.end();
        };
        res.on('close', () => { sent = mb; status.dataEnded(); });
        write();
    });
    // server.js parses JSON bodies globally (express.json).
    app.post('/speedtest/result', (req, res) => {
        const { single, multi } = req.body || {};
        if (Number.isFinite(single) && Number.isFinite(multi)) {
            log(`[Speed test] TV received ${single.toFixed(1)} Mbps on 1 connection, ${multi.toFixed(1)} Mbps on 4`);
            status.resultReceived(single, multi, remoteOf(req));
        }
        res.status(204).end();
    });
    return { getStatus: () => status.getStatus() };
}

module.exports = { registerSpeedTest, createSpeedTestStatus };
