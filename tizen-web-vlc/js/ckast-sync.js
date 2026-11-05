/* Reliable, revision-stamped PC playback intent. A newer action replaces older
 * pending actions; the complete snapshot is replayed after reconnect. */
var CkastSync = (function () {
    'use strict';
    var STORAGE_KEY = 'ckast_pc_audio_ip';
    var clientId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    var ws = null, reconnectTimer = null, retryTimer = null;
    var connected = false, initialized = false, lastStatusMessage = '';
    var lastSubtitleAck = null;
    var revision = 0, intent = null, acknowledged = -1, opening = false;
    var volumeSnapshot = null, volumeRevision = 0;
    function mirrorVolume() {
        try {
            if (typeof tizen === 'undefined' || !tizen.tvaudiocontrol) return;
            var level = tizen.tvaudiocontrol.getVolume();
            var muted = tizen.tvaudiocontrol.isMute();
            if (typeof level !== 'number' || !isFinite(level) || level < 0 || level > 100 || typeof muted !== 'boolean') return;
            if (!volumeSnapshot || volumeSnapshot.level !== level || volumeSnapshot.muted !== muted) {
                volumeSnapshot = { clientId: clientId, revision: ++volumeRevision, level: level, muted: muted };
            }
            transmit({ type: 'tv_volume', volume: volumeSnapshot });
        } catch (_) { /* Unsupported output modes leave PC volume unchanged. */ }
    }
    function watchVolume() {
        if (typeof tizen === 'undefined' || !tizen.tvaudiocontrol) return;
        try { tizen.tvaudiocontrol.setVolumeChangeListener(mirrorVolume); } catch (_) {}
        // Mute-only changes need polling; repetition also repairs dropped messages.
        setInterval(mirrorVolume, 1000);
        mirrorVolume();
    }
    function getSavedIp() {
        try { return String(localStorage.getItem(STORAGE_KEY) || '').trim(); }
        catch (_) { return ''; }
    }
    function setStatus(message) {
        lastStatusMessage = message;
        var el = document.getElementById('pc-sync-status');
        if (el) { el.textContent = message; el.className = 'pc-sync-badge ' + (connected ? 'connected' : 'disconnected'); }
    }
    function transmit(payload) {
        if (!ws || ws.readyState !== 1) return false;
        try { ws.send(JSON.stringify(payload)); return true; } catch (_) { return false; }
    }
    function armRetry() {
        clearTimeout(retryTimer);
        retryTimer = null;
        if (!intent || acknowledged >= intent.revision) return;
        retryTimer = setTimeout(function () {
            retryTimer = null;
            transmit({ type: 'playback_intent', intent: intent });
            armRetry();
        }, 1000);
    }
    function scheduleReconnect() {
        clearTimeout(reconnectTimer);
        if (!getSavedIp()) return;
        reconnectTimer = setTimeout(function () { connect(getSavedIp()); }, 3000);
    }
    function connect(ip) {
        ip = String(ip === undefined ? getSavedIp() : ip).trim();
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
        var old = ws;
        ws = null;
        connected = false;
        if (old) { try { old.close(); } catch (_) {} }
        if (!ip) { setStatus('PC Audio: No IP set'); return; }
        setStatus('PC Audio: Connecting to ' + ip + '...');
        var socket;
        try { socket = new WebSocket('ws://' + ip + ':8080/sync'); }
        catch (_) { scheduleReconnect(); return; }
        ws = socket;
        socket.onopen = function () {
            if (ws !== socket) return;
            connected = true;
            acknowledged = -1;
            mirrorVolume();
            setStatus('PC Audio: Connected' + (intent ? ' — synchronizing...' : ''));
            if (intent) transmit({ type: 'playback_intent', intent: intent });
            armRetry();
        };
        socket.onmessage = function (event) {
            if (ws !== socket) return;
            var message;
            try { message = JSON.parse(event.data); } catch (_) { return; }
            if (message.type === 'subtitle_load' || message.type === 'subtitle_delay') {
                if (!intent || message.clientId !== clientId || message.mediaId !== intent.mediaId || intent.state === 'stopped') {
                    transmit({ type: 'subtitle_ack', id: message.id, error: 'The TV movie has changed. Select the SRT again.' });
                    return;
                }
                if (lastSubtitleAck && lastSubtitleAck.id === message.id) { transmit(lastSubtitleAck); return; }
                var ack = { type: 'subtitle_ack', id: message.id };
                try {
                    if (message.type === 'subtitle_delay') ack.delaySeconds = Player.setPcSubtitleDelay(message.delaySeconds);
                    else ack.cueCount = Player.loadPcSubtitle(message.name, message.text);
                }
                catch (err) { ack.error = err.message || String(err); }
                lastSubtitleAck = ack;
                transmit(ack);
                return;
            }
            if (!intent || message.clientId !== clientId || message.revision !== intent.revision) return;
            if (message.type === 'intent_ack') {
                acknowledged = message.revision;
                clearTimeout(retryTimer);
                retryTimer = null;
                setStatus('PC Audio: Synced (' + getSavedIp() + ')');
            } else if (message.type === 'intent_error') {
                setStatus('PC Audio: ' + (message.error || 'Retrying playback command'));
            }
        };
        socket.onclose = function () {
            if (ws !== socket) return;
            ws = null;
            connected = false;
            setStatus('PC Audio: Disconnected — retrying...');
            scheduleReconnect();
        };
        socket.onerror = function () {
            if (ws !== socket) return;
            connected = false;
            setStatus('PC Audio: Connection error');
            try { socket.close(); } catch (_) { scheduleReconnect(); }
        };
    }
    function sendEvent(payload) {
        payload = payload || {};
        var type = payload.type;
        var changed = false;
        if (type === 'open') {
            intent = { clientId: clientId, revision: ++revision, state: 'paused', file: payload.file, position: 0 };
            intent.mediaId = clientId + ':' + revision;
            lastSubtitleAck = null;
            opening = true;
            changed = true;
        } else if (intent && /^(play|pause|stop|seek|seek_done)$/.test(type)) {
            if (type === 'play' || type === 'pause' || type === 'stop') {
                intent.state = type === 'play' ? 'playing' : type === 'pause' ? 'paused' : 'stopped';
                opening = false;
                intent.seeking = false;
            }
            if (type === 'seek') intent.seeking = true;
            if (type === 'seek_done') intent.seeking = false;
            var pos = type === 'seek' ? payload.targetTime : payload.timePos;
            if (typeof pos === 'number' && isFinite(pos) && pos >= 0) intent.position = pos;
            intent.revision = ++revision;
            changed = true;
        } else if (intent && type === 'sync_state') {
            var state = String(payload.playbackState || payload.state || '').toUpperCase();
            var time = payload.currentTime;
            // Opening auto-plays on the TV. Ordinary telemetry never changes
            // explicit pause/play intent, even if AVPlay reports stale state.
            if (opening && state === 'PLAYING') {
                opening = false;
                intent.state = 'playing';
                intent.revision = ++revision;
                changed = true;
            }
            if (!intent.seeking && typeof time === 'number' && isFinite(time) && time >= 0 &&
                ((intent.state === 'playing' && state === 'PLAYING') ||
                 (intent.state === 'paused' && state === 'PAUSED'))) intent.position = time;
        }
        var envelope = {};
        for (var key in payload) envelope[key] = payload[key];
        if (intent) envelope.intent = intent;
        var sent = transmit(envelope);
        if (changed) armRetry();
        return sent;
    }
    return {
        init: function () { if (initialized) return; initialized = true; watchVolume(); connect(getSavedIp()); },
        getSavedIp: getSavedIp,
        setPcIp: function (ip) {
            var clean = String(ip || '').trim();
            try { localStorage.setItem(STORAGE_KEY, clean); } catch (_) {}
            connect(clean);
            return clean;
        },
        connect: connect,
        sendEvent: sendEvent,
        isConnected: function () { return connected; },
        getStatus: function () { return lastStatusMessage; }
    };
})();
