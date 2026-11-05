const express = require('express');
const path = require('node:path');
const { MAX_SRT_BYTES } = require('./tvSubtitleRelay');

function registerSubtitlePage(app, relay) {
    const router = express.Router();
    router.use((req, res, next) => {
        const address = req.socket.remoteAddress;
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return res.status(403).json({ error: 'Open this page on the PC running CKast.' });
        if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) return res.status(403).json({ error: 'Use the local CKast subtitle page.' });
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.get('/', (_req, res) => res.sendFile(path.join(__dirname, '../subtitle-ui/index.html')));
    router.get('/app.js', (_req, res) => res.sendFile(path.join(__dirname, '../subtitle-ui/app.js')));
    router.get('/status', (_req, res) => res.json(relay.getStatus()));
    router.post('/delay', express.json(), async (req, res) => {
        try { res.json(await relay.setDelay(req.body && req.body.delaySeconds)); }
        catch (err) { res.status(400).json({ error: err.message }); }
    });
    router.post('/send', express.raw({ type: 'application/octet-stream', limit: MAX_SRT_BYTES }), async (req, res) => {
        try {
            const name = decodeURIComponent(req.headers['x-subtitle-name'] || '');
            res.json(await relay.sendBytes(name, req.body));
        } catch (err) { res.status(400).json({ error: err.message }); }
    });
    router.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.type === 'entity.too.large' ? 'SRT files must be no larger than 2 MB.' : err.message }));
    app.use('/subtitles', router);
}
module.exports = { registerSubtitlePage };
