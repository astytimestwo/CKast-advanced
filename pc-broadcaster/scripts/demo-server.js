'use strict';
// The desktop window in a plain browser, on made-up data:
//   npm run demo:browser   then open http://127.0.0.1:5173/?demo=tour
// Scenarios: tour, waiting, connected, playing, sending, picture-only,
// no-match, two-copies, reconnecting, port-busy, port-other, missing-tools,
// speed-testing, speed-result, empty-library. Add &platform=win32 for the
// Windows-only screens. Serves renderer/ on this computer only.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { CONTENT_SECURITY_POLICY, contentTypeFor, resolveRendererFile } = require('../electron/appProtocol');

const root = path.join(__dirname, '..', 'renderer');
const port = Number(process.env.PORT) || 5173;

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = resolveRendererFile(root, url.pathname);
    if (req.method !== 'GET' || !file || !fs.existsSync(file)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
    }
    res.writeHead(200, {
        'content-type': contentTypeFor(file),
        'content-security-policy': CONTENT_SECURITY_POLICY,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
    console.log(`CKast demo: http://127.0.0.1:${port}/?demo=tour`);
});
