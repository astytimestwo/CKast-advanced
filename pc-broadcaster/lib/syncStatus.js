'use strict';
// A read-only picture of the TV's /sync link for the desktop app: is the TV
// there, which movie it has open, where it is in it, and whether the laptop
// found that movie. It only watches the messages that already flow both ways;
// it never sends anything and never changes what the sync session does.

const path = require('node:path');

// The TV retries every 3 s and rescans its subnet every 30 s, so a drop that
// heals usually does so well within this window.
const RECONNECT_WINDOW_MS = 45000;
const NO_MATCH_ERROR = /^No matching PC file\b/;
const MAX_REVISIONS = 64;
const MAX_FEATURES = 20;

function cleanAddress(address) {
    const text = String(address || '');
    return text.startsWith('::ffff:') ? text.slice(7) : text;
}

function displayName(file) {
    return path.basename(String(file || '').replace(/\\/g, '/'));
}

function finiteOrNull(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function createSyncStatus({ now = Date.now, reconnectWindowMs = RECONNECT_WINDOW_MS } = {}) {
    let socket = null;
    let link = null;              // the connected TV
    let lastDrop = null;          // when and from where the last TV went away
    let connections = 0;
    let intent = null;            // the TV's latest playback intent
    let telemetry = null;         // the TV's latest sync_state sample
    let laptop = null;            // what the laptop made of the current movie
    const revisions = new Map();  // intent revision -> mediaId, to read replies

    function rememberRevision(clientId, revision, mediaId) {
        const key = clientId + '#' + revision;
        revisions.delete(key);
        revisions.set(key, mediaId);
        if (revisions.size > MAX_REVISIONS) revisions.delete(revisions.keys().next().value);
    }

    function attach(ws, req) {
        socket = ws;
        connections += 1;
        link = {
            remoteAddress: cleanAddress(req && req.socket && req.socket.remoteAddress),
            connectedAt: now(),
            lastMessageAt: null,
            features: []
        };
        telemetry = null;
        // The last intent stays: the TV replays it right after reconnecting,
        // and until then it is still the best answer to "what's on".
    }

    function detach(ws) {
        if (!socket || ws !== socket) return;
        socket = null;
        lastDrop = { at: now(), remoteAddress: link ? link.remoteAddress : '' };
        link = null;
        telemetry = null;
    }

    function takeIntent(next) {
        if (!next || typeof next !== 'object' || typeof next.clientId !== 'string' ||
            !Number.isSafeInteger(next.revision)) return;
        if (intent && intent.clientId === next.clientId && next.revision < intent.revision) return;
        const mediaId = typeof next.mediaId === 'string' ? next.mediaId : null;
        const movieChanged = !intent || intent.clientId !== next.clientId || intent.mediaId !== mediaId;
        intent = {
            clientId: next.clientId,
            revision: next.revision,
            mediaId,
            state: ['playing', 'paused', 'stopped'].includes(next.state) ? next.state : 'paused',
            file: typeof next.file === 'string' ? next.file : '',
            position: Math.max(0, finiteOrNull(next.position) || 0),
            seeking: !!next.seeking,
            buffering: !!next.buffering,
            at: now()
        };
        rememberRevision(next.clientId, next.revision, mediaId);
        if (movieChanged) laptop = null;
    }

    // Messages from the TV.
    function observe(ws, payload) {
        if (!socket || ws !== socket || !payload || typeof payload !== 'object') return;
        link.lastMessageAt = now();
        if (payload.type === 'client_info' && Array.isArray(payload.features)) {
            link.features = payload.features.filter((feature) => typeof feature === 'string').slice(0, MAX_FEATURES);
        }
        if (payload.type === 'sync_state') {
            telemetry = {
                currentTime: finiteOrNull(payload.currentTime),
                state: String(payload.playbackState || payload.state || '').toUpperCase(),
                at: now()
            };
        }
        takeIntent(payload.intent);
    }

    // Messages from the laptop to the TV: the intent replies say whether the
    // laptop could open the movie (an ack is only sent after MPV succeeded).
    function observeReply(ws, payload) {
        if (!socket || ws !== socket || !payload || !intent) return;
        if (payload.type !== 'intent_ack' && payload.type !== 'intent_error') return;
        if (payload.clientId !== intent.clientId) return;
        const mediaId = revisions.get(payload.clientId + '#' + payload.revision);
        if (mediaId === undefined || mediaId !== intent.mediaId) return;
        if (payload.type === 'intent_ack') {
            laptop = { state: 'found', error: null, at: now() };
        } else {
            const error = String(payload.error || 'Unknown error');
            laptop = { state: NO_MATCH_ERROR.test(error) ? 'missing' : 'failed', error, at: now() };
        }
    }

    function getStatus() {
        const current = now();
        let state = 'waiting';
        if (socket) state = 'connected';
        else if (lastDrop && current - lastDrop.at < reconnectWindowMs) state = 'reconnecting';

        // Once the reconnect window has passed, the TV is gone: no movie. The
        // intent is still kept, since a returning TV replays it anyway.
        const movie = state !== 'waiting' && intent && intent.state !== 'stopped' && intent.file ? {
            file: intent.file,
            name: displayName(intent.file),
            mediaId: intent.mediaId,
            state: intent.state,
            seeking: intent.seeking,
            buffering: intent.buffering,
            position: intent.position,
            positionAt: intent.at,
            revision: intent.revision
        } : null;

        return {
            state,
            everConnected: connections > 0,
            connections,
            remoteAddress: link ? link.remoteAddress : (lastDrop ? lastDrop.remoteAddress : ''),
            connectedAt: link ? link.connectedAt : null,
            lastMessageAt: link ? link.lastMessageAt : null,
            droppedAt: !socket && lastDrop ? lastDrop.at : null,
            tvApp: {
                features: link ? link.features.slice() : [],
                sendsSubtitleTracks: !!(link && link.features.includes('pc-subtitle-tracks'))
            },
            movie,
            laptop: movie ? (laptop ? { ...laptop } : { state: 'pending', error: null, at: null }) : null,
            telemetry: telemetry ? { ...telemetry } : null
        };
    }

    return { attach, detach, observe, observeReply, getStatus };
}

module.exports = { createSyncStatus, RECONNECT_WINDOW_MS, displayName };
