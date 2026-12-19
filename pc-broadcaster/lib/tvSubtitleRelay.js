const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const MAX_SRT_BYTES = 2 * 1024 * 1024;
// TV errors that only mean "not ready yet": its player is still opening the
// movie, or its intent has not caught up with ours.
const RETRYABLE_TV_ERROR = /ready|open a movie|movie has changed/i;
// Sent by TV apps that keep several keyed PC tracks. Older apps treat every
// subtitle_load as "show this now", so they only get manual sends.
const TRACKS_FEATURE = 'pc-subtitle-tracks';

// One request is on the wire at a time. Manual sends and delay changes jump
// ahead of the automatic track queue (an automatic track in flight is put
// back and sent again afterwards), so the page never waits behind it.
function createTvSubtitleRelay({ timeoutMs = 10000, retryMs = 1000, autoTracks = null, autoRetryWindowMs = 30000, autoRetryDelayMs = 2000, log = () => {} } = {}) {
    let socket = null, movie = null, pending = null;
    let delaySeconds = 0;
    // The movie delaySeconds belongs to. It outlives a dropped socket: the TV
    // keeps its PC subtitle delay when it reconnects to the same movie.
    let delayMovie = null;
    let manual = null;          // next manual request waiting for the slot
    let autoQueue = [];         // automatic tracks waiting for the slot
    let auto = { generation: 0, state: 'idle', tracks: [] };
    let autoRetryTimer = null;
    let tvTakesTracks = false;  // the connected TV app announced TRACKS_FEATURE

    const connected = () => !!(socket && socket.readyState === 1);
    const sameMovie = (a, b) => !!(a && b && a.clientId === b.clientId && a.mediaId === b.mediaId);

    function transmit() {
        if (pending && connected()) {
            try { socket.send(JSON.stringify(pending.message)); } catch (_) {}
        }
    }
    function clearTimers(request) { clearTimeout(request.timeout); clearInterval(request.retry); }
    function finish(error, result) {
        if (!pending) return;
        const request = pending;
        pending = null;
        clearTimers(request);
        if (request.auto) settleAuto(request.auto, error);
        else if (error) request.reject(new Error(error));
        else request.resolve(result);
        pump();
    }
    function start(request) {
        pending = request;
        request.message.id = randomUUID();
        request.timeout = setTimeout(() => finish(request.timeoutError), timeoutMs);
        request.retry = setInterval(transmit, retryMs);
        transmit();
    }
    function pump() {
        if (pending) return;
        if (manual) { const request = manual; manual = null; start(request); return; }
        if (autoRetryTimer || !autoQueue.length || !movie || !connected()) return;
        const item = autoQueue[0];
        if (item.generation !== auto.generation) { autoQueue.shift(); pump(); return; }
        item.track.state = 'sending';
        start({
            auto: item,
            timeoutError: 'TV did not confirm subtitles.',
            message: { type: 'subtitle_load', id: '', ...item.target, name: item.track.name, text: item.track.text, key: item.track.key, lang: item.track.lang, label: item.track.label, select: false }
        });
    }
    // An automatic track was answered (or timed out): next one, or retry it.
    function settleAuto(item, error) {
        if (item.generation !== auto.generation) return;
        if (!error) {
            autoQueue.shift();
            item.track.state = 'loaded';
            item.track.cueCount = item.cueCount;
            item.track.error = null;
            auto.windowStart = Date.now(); // the TV is ready; give later tracks a fresh window
        } else if (error === 'preempted') {
            item.track.state = 'queued';
        } else if ((RETRYABLE_TV_ERROR.test(error) || /did not confirm/.test(error)) && Date.now() - auto.windowStart < autoRetryWindowMs) {
            item.track.state = 'waiting';
            item.track.error = error;
            clearTimeout(autoRetryTimer);
            autoRetryTimer = setTimeout(() => { autoRetryTimer = null; pump(); }, autoRetryDelayMs);
        } else {
            autoQueue.shift();
            item.track.state = 'failed';
            item.track.error = error;
            log('[Subtitles] TV did not take ' + item.track.label + ': ' + error);
        }
        if (!autoQueue.some(entry => entry.generation === auto.generation) && auto.state === 'sending') auto.state = 'done';
    }
    function cancelAuto() {
        auto.generation++;
        autoQueue = [];
        clearTimeout(autoRetryTimer); autoRetryTimer = null;
        auto.state = 'idle'; auto.tracks = []; auto.error = null;
        if (pending && pending.auto) finish('cancelled');
    }
    function startAuto(target) {
        cancelAuto();
        if (typeof autoTracks !== 'function' || !target.file || !tvTakesTracks) return;
        const generation = auto.generation;
        auto.state = 'collecting';
        Promise.resolve().then(() => autoTracks(target.file)).then(tracks => {
            if (generation !== auto.generation || !sameMovie(movie, target)) return;
            const usable = (Array.isArray(tracks) ? tracks : []).filter(track => track && typeof track.text === 'string' && track.text.includes('-->') && Buffer.byteLength(track.text) <= MAX_SRT_BYTES);
            auto.tracks = usable.map(track => ({ key: String(track.key), lang: track.lang || '', label: track.label || track.name, name: track.name || 'Subtitles.srt', text: track.text, state: 'queued', cueCount: null, error: null }));
            auto.state = auto.tracks.length ? 'sending' : 'none';
            auto.windowStart = Date.now();
            autoQueue = auto.tracks.map(track => ({ generation, target: { ...target }, track }));
            pump();
        }).catch(err => {
            if (generation !== auto.generation) return;
            auto.state = 'failed';
            auto.error = err && err.message || String(err);
            log('[Subtitles] Could not prepare PC subtitles: ' + auto.error);
        });
    }
    function rejectManual(error) {
        if (!manual) return;
        const request = manual; manual = null;
        request.reject(new Error(error));
    }
    // Manual requests take the slot now: an automatic track in flight is
    // re-queued; a manual one is replaced, as before.
    function submitManual(request) {
        return new Promise((resolve, reject) => {
            request.resolve = resolve; request.reject = reject;
            rejectManual('Replaced by another subtitle selection.');
            const current = pending;
            manual = request; // set first: finish() pumps the next request
            if (current && current.auto) finish('preempted');
            else if (current) finish('Replaced by another subtitle selection.');
            pump();
        });
    }

    function receive(source, payload) {
        if (source !== socket) return;
        if (payload.type === 'client_info') {
            const before = tvTakesTracks;
            tvTakesTracks = Array.isArray(payload.features) && payload.features.includes(TRACKS_FEATURE);
            if (!before && tvTakesTracks && movie) startAuto(movie);
        }
        const intent = payload.intent;
        if (intent && typeof intent.clientId === 'string' && typeof intent.mediaId === 'string') {
            const next = intent.state === 'stopped' ? null : { clientId: intent.clientId, mediaId: intent.mediaId, file: intent.file };
            const changed = !sameMovie(movie, next);
            if (pending && !pending.auto && !sameMovie(next, pending.message)) finish('TV movie changed; choose subtitles for the new movie.');
            if (manual && !sameMovie(next, manual.message)) rejectManual('TV movie changed; choose subtitles for the new movie.');
            if (changed && !sameMovie(delayMovie, next)) delaySeconds = 0;
            if (next) delayMovie = next;
            movie = next;
            if (changed) { if (next) startAuto(next); else cancelAuto(); }
        }
        if (pending && payload.type === 'subtitle_ack' && payload.id === pending.message.id) {
            const message = pending.message;
            if (payload.error) finish(String(payload.error));
            else if (message.type === 'subtitle_delay') {
                delaySeconds = message.delaySeconds;
                finish(null, { delaySeconds });
            } else if (pending.auto) {
                pending.auto.cueCount = payload.cueCount;
                finish(null);
            } else { delaySeconds = 0; finish(null, { name: message.name, cueCount: payload.cueCount }); }
        }
        pump();
    }
    function sendBytes(fileName, bytes, target = movie && { ...movie }) {
        if (!target || !movie || !connected()) throw new Error('Open a movie in the TV app and connect PC Audio first.');
        if (typeof fileName !== 'string' || path.extname(fileName).toLowerCase() !== '.srt') throw new Error('Choose an SRT subtitle file.');
        if (!Buffer.isBuffer(bytes) || bytes.length > MAX_SRT_BYTES) throw new Error('SRT files must be no larger than 2 MB.');
        let encoding = 'utf-8';
        if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
        if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
        let text;
        try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
        catch (_) { throw new Error('Save the SRT as UTF-8 or UTF-16 and try again.'); }
        if (!text.trim() || !text.includes('-->')) throw new Error('The selected file contains no SRT timestamps.');
        if (!sameMovie(movie, target)) throw new Error('TV movie changed while reading subtitles. Please select the file again.');
        const { clientId, mediaId, file } = target;
        return submitManual({
            timeoutError: 'TV did not confirm subtitles. Check its connection and try again.',
            message: { type: 'subtitle_load', id: '', clientId, mediaId, file, name: path.basename(fileName), text, key: 'manual', label: 'PC: ' + path.basename(fileName), select: true }
        });
    }
    return {
        sendBytes,
        setDelay(value) {
            if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 60) throw new Error('Subtitle delay must be between -60 and 60 seconds.');
            if (!movie || !connected()) throw new Error('Connect the TV and open a movie first.');
            if ((pending && !pending.auto) || manual) throw new Error('Wait for the current subtitle request to finish.');
            return submitManual({
                timeoutError: 'TV did not confirm the subtitle delay. Try again.',
                message: { type: 'subtitle_delay', id: '', ...movie, delaySeconds: Math.round(value * 1000) / 1000 }
            });
        },
        attach(source) { socket = source; movie = null; tvTakesTracks = false; cancelAuto(); },
        detach(source) { if (socket === source) { socket = null; movie = null; tvTakesTracks = false; cancelAuto(); } },
        receive,
        getStatus: () => ({
            delaySeconds, mediaId: movie && movie.mediaId, connected: connected(), movie: movie && movie.file, available: !!(movie && connected()),
            autoSubtitles: {
                state: auto.state,
                error: auto.error || null,
                tracks: auto.tracks.map(({ key, lang, label, state, cueCount, error }) => ({ key, lang, label, state, cueCount, error }))
            }
        }),
        async sendFile(filePath) {
            if (!movie || !connected()) throw new Error('Open a movie in the TV app and connect PC Audio first.');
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
        close() {
            cancelAuto();
            rejectManual('Server is shutting down.');
            finish('Server is shutting down.');
            socket = null; movie = null;
        }
    };
}
module.exports = { createTvSubtitleRelay, MAX_SRT_BYTES, TRACKS_FEATURE };
