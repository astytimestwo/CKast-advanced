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
    /* Self-healing link: the laptop sends a heartbeat every 2 s, so silence means
     * the socket is dead. If the saved laptop IP stops answering, the TV's /24 is
     * scanned for GET :8080/ckast/hello. */
    var RETRY_MS = 3000, CONNECT_TIMEOUT_MS = 5000, DEAD_AFTER_MS = 7000;
    var SCAN_INTERVAL_MS = 30000, PROBE_TIMEOUT_MS = 1200, SCAN_PARALLEL = 28;
    var connectTimer = null, attemptStartedAt = 0, lastMessageAt = 0, failures = 0;
    var scanning = false, scanId = 0, lastScanAt = null, scanRequests = [];
    var everConnected = false, dropNotified = false;
    /* Keep connection toasts out of the way during a movie: a drop that heals
     * within LOST_TOAST_AFTER_MS shows nothing at all, and the "lost" toast (with
     * its matching "back") appears at most once per TOAST_QUIET_MS. */
    var LOST_TOAST_AFTER_MS = 5000, TOAST_QUIET_MS = 120000;
    var lostToastTimer = null, lastLostToastAt = null;
    function notify(message) {
        try { if (typeof UI !== 'undefined' && UI && UI.toast) UI.toast(message); } catch (_) {}
    }
    function announceDropLater() {
        if (dropNotified || lostToastTimer) return;
        lostToastTimer = setTimeout(function () {
            lostToastTimer = null;
            if (connected) return;
            if (lastLostToastAt !== null && Date.now() - lastLostToastAt < TOAST_QUIET_MS) return;
            lastLostToastAt = Date.now();
            dropNotified = true;
            notify('Laptop audio lost — reconnecting…');
        }, LOST_TOAST_AFTER_MS);
    }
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
    function validIp(ip) {
        var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
        if (!m) return false;
        for (var i = 1; i <= 4; i++) if (+m[i] > 255) return false;
        return m[1] !== '0' && m[1] !== '127';
    }
    function subnetOf(ip) {
        return validIp(ip) ? String(ip).trim().replace(/\d+$/, '') : '';
    }
    function saveIp(ip) {
        try { localStorage.setItem(STORAGE_KEY, ip); } catch (_) {}
        try {
            var input = document.getElementById('ckast-pc-ip');
            if (input) input.value = ip;
        } catch (_) {}
    }
    function canScan() {
        return typeof XMLHttpRequest !== 'undefined' && !scanning &&
            (lastScanAt === null || Date.now() - lastScanAt >= SCAN_INTERVAL_MS);
    }
    function wantsScan() { return (!getSavedIp() || failures >= 2) && canScan(); }
    /* Plans the next way back to the laptop while disconnected: a subnet scan when
     * allowed and needed, otherwise another try of the saved IP. */
    function nextAttempt(delay) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
        if (connected || ws || scanning) return;
        if (wantsScan()) { startScan(); return; }
        if (!getSavedIp() && typeof XMLHttpRequest === 'undefined') { setStatus('PC Audio: No IP set'); return; }
        reconnectTimer = setTimeout(function () {
            reconnectTimer = null;
            if (connected || ws || scanning) return;
            if (wantsScan()) startScan();
            else if (getSavedIp()) connect(getSavedIp(), true);
            else nextAttempt(RETRY_MS);
        }, delay);
    }
    function attemptFailed(ip) {
        failures++;
        setStatus('PC Audio: Cannot reach ' + (ip || 'laptop') + ' — retrying...');
        // Attempts start every RETRY_MS, or right after a slow (timed-out) attempt.
        nextAttempt(Math.max(0, RETRY_MS - (Date.now() - attemptStartedAt)));
    }
    function connectionLost(reason) {
        failures = 0;
        announceDropLater();
        setStatus('PC Audio: ' + reason + ' — reconnecting...');
        var ip = getSavedIp();
        if (ip) connect(ip, true); else nextAttempt(0);
    }
    function supervise() {
        if (connected && ws && Date.now() - lastMessageAt > DEAD_AFTER_MS) {
            var dead = ws;
            ws = null;
            connected = false;
            try { dead.close(); } catch (_) {}
            connectionLost('No reply from laptop');
        } else if (!connected && !ws && !scanning && !reconnectTimer) {
            nextAttempt(RETRY_MS); // Safety net: never sit disconnected with nothing pending.
        }
    }
    function findTvIp(callback) {
        var done = false, guard = null;
        function finish(ip) {
            if (done) return;
            done = true;
            clearTimeout(guard);
            callback(validIp(ip) ? String(ip).trim() : '');
        }
        try {
            if (typeof webapis !== 'undefined' && webapis.network && typeof webapis.network.getIp === 'function') {
                var ip = webapis.network.getIp();
                if (validIp(ip)) { finish(ip); return; }
            }
        } catch (_) {}
        if (typeof tizen === 'undefined' || !tizen.systeminfo || typeof tizen.systeminfo.getPropertyValue !== 'function') { finish(''); return; }
        guard = setTimeout(function () { finish(''); }, 2000);
        function read(properties) {
            if (done) return;
            if (!properties.length) { finish(''); return; }
            var next = function () { read(properties.slice(1)); };
            try {
                tizen.systeminfo.getPropertyValue(properties[0], function (info) {
                    if (info && validIp(info.ipAddress)) finish(info.ipAddress); else next();
                }, next);
            } catch (_) { next(); }
        }
        read(['WIFI_NETWORK', 'ETHERNET_NETWORK']);
    }
    function cancelScan() {
        scanId++;
        scanning = false;
        var pending = scanRequests;
        scanRequests = [];
        for (var i = 0; i < pending.length; i++) { try { pending[i].abort(); } catch (_) {} }
    }
    function scanFinished(id, ip) {
        if (!scanning || id !== scanId) return;
        cancelScan();
        if (ip) {
            saveIp(ip);
            failures = 0;
            connect(ip, true);
        } else {
            setStatus('PC Audio: Laptop not found — is CKast running on the laptop?');
            nextAttempt(RETRY_MS);
        }
    }
    function runProbes(id, candidates) {
        var next = 0, active = 0;
        function launch() {
            while (id === scanId && active < SCAN_PARALLEL && next < candidates.length) probe(candidates[next++]);
            if (id === scanId && active === 0 && next >= candidates.length) scanFinished(id, null);
        }
        function probe(ip) {
            var xhr, settled = false, timer = null;
            active++;
            function done(found) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                for (var i = 0; i < scanRequests.length; i++) if (scanRequests[i] === xhr) { scanRequests.splice(i, 1); break; }
                active--;
                if (id !== scanId) return;
                if (found) scanFinished(id, ip); else launch();
            }
            try {
                xhr = new XMLHttpRequest();
                xhr.open('GET', 'http://' + ip + ':8080/ckast/hello', true);
                xhr.timeout = PROBE_TIMEOUT_MS;
                xhr.onreadystatechange = function () {
                    if (xhr.readyState !== 4) return;
                    var ok = false;
                    if (xhr.status === 200) { try { ok = JSON.parse(xhr.responseText).app === 'ckast'; } catch (_) {} }
                    done(ok);
                };
                xhr.ontimeout = xhr.onerror = xhr.onabort = function () { done(false); };
                scanRequests.push(xhr);
                xhr.send();
            } catch (_) { done(false); return; }
            // Backstop for platforms that ignore xhr.timeout.
            if (!settled) timer = setTimeout(function () { try { xhr.abort(); } catch (_) {} done(false); }, PROBE_TIMEOUT_MS + 300);
        }
        launch();
    }
    function startScan() {
        if (scanning || connected || ws || typeof XMLHttpRequest === 'undefined') return;
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
        scanning = true;
        lastScanAt = Date.now();
        var id = ++scanId;
        setStatus('PC Audio: Searching for laptop...');
        findTvIp(function (tvIp) {
            if (id !== scanId) return;
            var saved = getSavedIp();
            var subnet = subnetOf(tvIp) || subnetOf(saved);
            var candidates = saved ? [saved] : [];
            if (subnet) {
                for (var host = 1; host <= 254; host++) {
                    var candidate = subnet + host;
                    if (candidate !== tvIp && candidate !== saved) candidates.push(candidate);
                }
                setStatus('PC Audio: Searching for laptop on ' + subnet + 'x...');
            }
            if (!candidates.length) { scanFinished(id, null); return; }
            runProbes(id, candidates);
        });
    }
    function connect(ip, automatic) {
        ip = String(ip === undefined ? getSavedIp() : ip).trim();
        if (!automatic) { failures = 0; cancelScan(); }
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
        clearTimeout(connectTimer);
        connectTimer = null;
        var old = ws;
        ws = null;
        connected = false;
        if (old) { try { old.close(); } catch (_) {} }
        if (!ip) { setStatus('PC Audio: No IP set'); if (!automatic) nextAttempt(0); return; }
        setStatus('PC Audio: Connecting to ' + ip + '...');
        attemptStartedAt = Date.now();
        var socket, opened = false;
        try { socket = new WebSocket('ws://' + ip + ':8080/sync'); }
        catch (_) { attemptFailed(ip); return; }
        ws = socket;
        connectTimer = setTimeout(function () {
            connectTimer = null;
            if (ws !== socket || opened) return;
            ws = null;
            try { socket.close(); } catch (_) {}
            attemptFailed(ip);
        }, CONNECT_TIMEOUT_MS);
        function ended() {
            ws = null;
            connected = false;
            clearTimeout(connectTimer);
            connectTimer = null;
            if (opened) connectionLost('Connection lost'); else attemptFailed(ip);
        }
        socket.onopen = function () {
            if (ws !== socket) return;
            clearTimeout(connectTimer);
            connectTimer = null;
            opened = true;
            connected = true;
            failures = 0;
            lastMessageAt = Date.now();
            acknowledged = -1;
            mirrorVolume();
            setStatus('PC Audio: Connected' + (intent ? ' — synchronizing...' : ''));
            clearTimeout(lostToastTimer);
            lostToastTimer = null;
            if (!everConnected) notify('Connected to laptop audio');
            else if (dropNotified) notify('Laptop audio back');
            everConnected = true;
            dropNotified = false;
            // Lets the laptop send its English/Hindi tracks without selecting them.
            transmit({ type: 'client_info', features: ['pc-subtitle-tracks'] });
            if (intent) transmit({ type: 'playback_intent', intent: intent });
            armRetry();
        };
        socket.onmessage = function (event) {
            if (ws !== socket) return;
            lastMessageAt = Date.now(); // Any message, heartbeat or not, proves the link is alive.
            var message;
            try { message = JSON.parse(event.data); } catch (_) { return; }
            if (!message || message.type === 'heartbeat') return;
            if (message.type === 'subtitle_load' || message.type === 'subtitle_delay') {
                if (!intent || message.clientId !== clientId || message.mediaId !== intent.mediaId || intent.state === 'stopped') {
                    transmit({ type: 'subtitle_ack', id: message.id, error: 'The TV movie has changed. Select the SRT again.' });
                    return;
                }
                if (lastSubtitleAck && lastSubtitleAck.id === message.id) { transmit(lastSubtitleAck); return; }
                var ack = { type: 'subtitle_ack', id: message.id };
                try {
                    if (message.type === 'subtitle_delay') ack.delaySeconds = Player.setPcSubtitleDelay(message.delaySeconds);
                    else ack.cueCount = Player.loadPcSubtitle(message.name, message.text,
                        { key: message.key, lang: message.lang, label: message.label, select: message.select });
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
            ended();
        };
        socket.onerror = function () {
            if (ws !== socket) return;
            setStatus('PC Audio: Connection error');
            try { socket.close(); } catch (_) { ended(); }
        };
    }
    function sendEvent(payload) {
        payload = payload || {};
        var type = payload.type;
        var changed = false;
        if (type === 'open') {
            intent = { clientId: clientId, revision: ++revision, state: 'paused', file: payload.file, position: 0, buffering: false };
            intent.mediaId = clientId + ':' + revision;
            lastSubtitleAck = null;
            opening = true;
            changed = true;
        } else if (intent && type === 'buffering') {
            // The laptop pauses at the TV's position while it buffers and
            // resumes from there once the TV has data again.
            var active = !!payload.active;
            if (intent.buffering !== active && intent.state !== 'stopped') {
                intent.buffering = active;
                var at = payload.timePos;
                if (!intent.seeking && typeof at === 'number' && isFinite(at) && at >= 0) intent.position = at;
                intent.revision = ++revision;
                changed = true;
            }
        } else if (intent && /^(play|pause|stop|seek|seek_done)$/.test(type)) {
            if (type === 'play' || type === 'pause' || type === 'stop') {
                intent.state = type === 'play' ? 'playing' : type === 'pause' ? 'paused' : 'stopped';
                opening = false;
                intent.seeking = false;
                if (type === 'stop') intent.buffering = false;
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
            // AVPlay says PLAYING while it still buffers at 0:00, so audio
            // starts only once the picture actually moves.
            if (opening && state === 'PLAYING' && typeof time === 'number' && time > 0) {
                opening = false;
                intent.state = 'playing';
                if (!intent.seeking && isFinite(time)) intent.position = time;
                intent.revision = ++revision;
                changed = true;
            }
            // Safety net for firmware that never reports the end of buffering:
            // the picture moving again releases the hold.
            if (intent.buffering && state === 'PLAYING' && !intent.seeking &&
                typeof time === 'number' && isFinite(time) && time > intent.position + 1) {
                intent.buffering = false;
                intent.position = time;
                intent.revision = ++revision;
                changed = true;
            }
            if (!intent.seeking && !intent.buffering && typeof time === 'number' && isFinite(time) && time >= 0 &&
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
        init: function () {
            if (initialized) return;
            initialized = true;
            // Before watchVolume: one-second liveness check and reconnect safety net.
            if (typeof setInterval === 'function') setInterval(supervise, 1000);
            watchVolume();
            connect(getSavedIp());
        },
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
