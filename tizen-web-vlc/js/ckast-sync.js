/* CKast Sync Module for Tizen TV
 * Manages dynamic PC IP persistence (stored in localStorage) and handles real-time
 * WebSocket communication with the Laptop PC Audio Engine (ws://<PC_IP>:8080/sync).
 */

var CkastSync = (function () {
    'use strict';

    var STORAGE_KEY = 'ckast_pc_audio_ip';
    var DEFAULT_PORT = 8080;
    var ws = null;
    var reconnectTimer = null;
    var connected = false;
    var lastStatusMessage = '';

    function normalizeIp(ip) {
        return String(ip || '').trim();
    }

    function getSavedIp() {
        try {
            if (typeof Settings !== 'undefined' && Settings.get) {
                var fromSettings = Settings.get('pcAudioIp');
                if (fromSettings) return normalizeIp(fromSettings);
            }
            return normalizeIp(localStorage.getItem(STORAGE_KEY));
        } catch (e) {
            return '';
        }
    }

    function saveIp(ip) {
        var cleanIp = normalizeIp(ip);
        try {
            localStorage.setItem(STORAGE_KEY, cleanIp);
            if (typeof Settings !== 'undefined' && Settings.set) {
                Settings.set('pcAudioIp', cleanIp);
            }
        } catch (e) { }
        return cleanIp;
    }

    function setStatus(msg) {
        lastStatusMessage = msg;
        var el = document.getElementById('pc-sync-status');
        if (el) {
            el.textContent = msg;
            el.className = 'pc-sync-badge ' + (connected ? 'connected' : 'disconnected');
        }
    }

    function scheduleReconnect() {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(function () {
            if (getSavedIp()) {
                connect(getSavedIp());
            }
        }, 5000);
    }

    function connect(targetIp) {
        var ip = normalizeIp(targetIp || getSavedIp());
        if (!ip) {
            connected = false;
            setStatus('PC Audio: No IP set');
            return;
        }

        saveIp(ip);

        if (ws) {
            try { ws.close(); } catch (e) { }
            ws = null;
        }

        var socketUrl = 'ws://' + ip + ':' + DEFAULT_PORT + '/sync';
        setStatus('PC Audio: Connecting to ' + ip + '...');

        try {
            ws = new WebSocket(socketUrl);
        } catch (e) {
            connected = false;
            setStatus('PC Audio: Connection failed');
            scheduleReconnect();
            return;
        }

        ws.onopen = function () {
            connected = true;
            setStatus('PC Audio: Synced (' + ip + ')');
            if (reconnectTimer) clearTimeout(reconnectTimer);
        };

        ws.onmessage = function (evt) {
            // Process any server feedback messages
        };

        ws.onclose = function () {
            connected = false;
            setStatus('PC Audio: Disconnected');
            scheduleReconnect();
        };

        ws.onerror = function () {
            connected = false;
            setStatus('PC Audio: Error');
        };
    }

    function sendEvent(payload) {
        if (!ws || ws.readyState !== 1) return false;
        try {
            ws.send(JSON.stringify(payload || {}));
            return true;
        } catch (e) {
            return false;
        }
    }

    function setPcIpAndConnect(newIp) {
        var clean = saveIp(newIp);
        connect(clean);
        return clean;
    }

    return {
        init: function () {
            var saved = getSavedIp();
            if (saved) connect(saved);
            else setStatus('PC Audio: Disconnected (Set IP in Settings)');
        },
        getSavedIp: getSavedIp,
        setPcIp: setPcIpAndConnect,
        connect: connect,
        sendEvent: sendEvent,
        isConnected: function () { return connected; },
        getStatus: function () { return lastStatusMessage; }
    };
})();
