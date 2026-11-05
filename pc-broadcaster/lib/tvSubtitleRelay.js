const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const MAX_SRT_BYTES = 2 * 1024 * 1024;

function createTvSubtitleRelay({ timeoutMs = 10000, retryMs = 1000 } = {}) {
    let socket = null, movie = null, pending = null;
    let delaySeconds = 0;
    function finish(error, result) {
        if (!pending) return;
        const request = pending;
        pending = null;
        clearTimeout(request.timeout); clearInterval(request.retry);
        if (error) request.reject(new Error(error)); else request.resolve(result);
    }
    function transmit() {
        if (pending && socket && socket.readyState === 1) {
            try { socket.send(JSON.stringify(pending.message)); } catch (_) {}
        }
    }
    function receive(source, payload) {
        if (source !== socket) return;
        const intent = payload.intent;
        if (intent && typeof intent.clientId === 'string' && typeof intent.mediaId === 'string') {
            const next = intent.state === 'stopped' ? null : { clientId: intent.clientId, mediaId: intent.mediaId, file: intent.file };
            if (pending && (!next || next.clientId !== pending.message.clientId || next.mediaId !== pending.message.mediaId)) finish('TV movie changed; choose subtitles for the new movie.');
            if (!movie || !next || movie.mediaId !== next.mediaId || movie.clientId !== next.clientId) delaySeconds = 0;
            movie = next;
        }
        if (pending && payload.type === 'subtitle_ack' && payload.id === pending.message.id) {
            if (payload.error) finish(String(payload.error));
            else if (pending.message.type === 'subtitle_delay') {
                delaySeconds = pending.message.delaySeconds;
                finish(null, { delaySeconds });
            } else { delaySeconds = 0; finish(null, { name: pending.message.name, cueCount: payload.cueCount }); }
        }
    }
    function sendBytes(fileName, bytes, target = movie && { ...movie }) {
        if (!target || !movie || !socket || socket.readyState !== 1) throw new Error('Open a movie in the TV app and connect PC Audio first.');
        if (typeof fileName !== 'string' || path.extname(fileName).toLowerCase() !== '.srt') throw new Error('Choose an SRT subtitle file.');
        if (!Buffer.isBuffer(bytes) || bytes.length > MAX_SRT_BYTES) throw new Error('SRT files must be no larger than 2 MB.');
        let encoding = 'utf-8';
        if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
        if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
        let text;
        try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
        catch (_) { throw new Error('Save the SRT as UTF-8 or UTF-16 and try again.'); }
        if (!text.trim() || !text.includes('-->')) throw new Error('The selected file contains no SRT timestamps.');
        if (!movie || movie.clientId !== target.clientId || movie.mediaId !== target.mediaId) throw new Error('TV movie changed while reading subtitles. Please select the file again.');
        finish('Replaced by another subtitle selection.');
        return new Promise((resolve, reject) => {
            const message = { type: 'subtitle_load', id: randomUUID(), ...target, name: path.basename(fileName), text };
            pending = { message, resolve, reject };
            pending.timeout = setTimeout(() => finish('TV did not confirm subtitles. Check its connection and try again.'), timeoutMs);
            pending.retry = setInterval(transmit, retryMs);
            transmit();
        });
    }
    return {
        sendBytes,
        setDelay(value) {
            if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 60) throw new Error('Subtitle delay must be between -60 and 60 seconds.');
            if (!movie || !socket || socket.readyState !== 1) throw new Error('Connect the TV and open a movie first.');
            if (pending) throw new Error('Wait for the current subtitle request to finish.');
            return new Promise((resolve, reject) => {
                pending = { message: { type: 'subtitle_delay', id: randomUUID(), ...movie, delaySeconds: Math.round(value * 1000) / 1000 }, resolve, reject };
                pending.timeout = setTimeout(() => finish('TV did not confirm the subtitle delay. Try again.'), timeoutMs);
                pending.retry = setInterval(transmit, retryMs);
                transmit();
            });
        },
        attach(source) { socket = source; movie = null; },
        detach(source) { if (socket === source) { socket = null; movie = null; } },
        receive,
        getStatus: () => ({ delaySeconds, mediaId: movie && movie.mediaId, connected: !!(socket && socket.readyState === 1), movie: movie && movie.file, available: !!(movie && socket && socket.readyState === 1) }),
        async sendFile(filePath) {
            if (!movie || !socket || socket.readyState !== 1) throw new Error('Open a movie in the TV app and connect PC Audio first.');
            const target = { ...movie };
            if (path.extname(filePath).toLowerCase() !== '.srt') throw new Error('Choose an SRT subtitle file.');
            const handle = await fs.open(filePath, 'r');
            let bytes;
            try {
                const info = await handle.stat();
                if (!info.isFile() || info.size > MAX_SRT_BYTES) throw new Error('SRT files must be no larger than 2 MB.');
                bytes = Buffer.alloc(MAX_SRT_BYTES + 1);
                let length = 0, count;
                do { count = (await handle.read(bytes, length, bytes.length - length, null)).bytesRead; length += count; } while (count && length < bytes.length);
                if (length > MAX_SRT_BYTES) throw new Error('SRT files must be no larger than 2 MB.');
                bytes = bytes.subarray(0, length);
            } finally { await handle.close(); }
            return sendBytes(path.basename(filePath), bytes, target);

        },
        close() { finish('Server is shutting down.'); socket = null; movie = null; }
    };
}
module.exports = { createTvSubtitleRelay, MAX_SRT_BYTES };
