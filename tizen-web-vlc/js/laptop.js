/* ============================================================================
 * Laptop library browser (web side).
 * ----------------------------------------------------------------------------
 * Browses the CKast laptop's movie library over HTTP and plays files straight
 * from it. Modelled on js/smb.js: same #view-browse markup, same Back
 * handling, and playback goes through the app's normal playFromList() path,
 * so next/prev, auto-play, recent, watched and URI-based resume all work.
 *
 * The laptop's address is the PC Audio IP the sync link already uses
 * (CkastSync.getSavedIp()); the API lives on port 8080:
 *   GET /library/list?path=<dir>   → { path, entries: [{ name, isDir, size }] }
 *                                    (+ overLimit: [{ name, mbps }], maxMbps)
 *   GET /library/file/<seg>/<seg>  → the file itself (Range-capable)
 * No sidecar subtitles are attached: the laptop sends subtitles itself.
 * ==========================================================================*/

var Laptop = (function () {

    var PORT = 8080;
    var LIST_TIMEOUT_MS = 4000;
    var NOT_FOUND_MSG = 'Laptop not found. Start CKast on the laptop (start-advanced.bat) — ' +
                        'the TV connects to it automatically.';

    function dbg(msg) { if (typeof Debug !== 'undefined' && Debug.send) Debug.send('LAPTOP', msg); }

    function savedIp() {
        try {
            if (typeof CkastSync !== 'undefined' && CkastSync.getSavedIp)
                return String(CkastSync.getSavedIp() || '').trim();
        } catch (e) {}
        return '';
    }
    function baseUrl(ip) { return 'http://' + ip + ':' + PORT; }

    /* Library paths are relative to the library root, '/'-separated, with ''
     * meaning the root. */
    function join(dir, name) { return dir ? dir.replace(/\/+$/, '') + '/' + name : name; }

    function listUrl(ip, path) {
        return baseUrl(ip) + '/library/list?path=' + encodeURIComponent(path || '');
    }

    /* The URL handed to AVPlay. Each segment is encoded separately so the URL
     * ends with the encoded file name — player.js reports that last segment
     * to the laptop as the movie's file name for audio matching. */
    function playUrl(ip, path) {
        var segs = String(path || '').split('/');
        var out = [];
        for (var i = 0; i < segs.length; i++) if (segs[i]) out.push(encodeURIComponent(segs[i]));
        return baseUrl(ip) + '/library/file/' + out.join('/');
    }

    /* GET JSON. A transport failure (error/timeout) is flagged `unreachable`
     * so the caller can show the "Laptop not found" help; a server error
     * body { error } surfaces its message. */
    function getJson(url, cb) {
        var done = false;
        function finish(err, res) { if (done) return; done = true; cb(err, res); }
        var x = new XMLHttpRequest();
        x.open('GET', url, true);
        x.timeout = LIST_TIMEOUT_MS;
        x.onload = function () {
            var body = null;
            try { body = JSON.parse(x.responseText); } catch (e) {}
            if (x.status >= 200 && x.status < 300) {
                if (body && body.entries) return finish(null, body);
                return finish(new Error('Bad response from the laptop'));
            }
            if (x.status === 0) {
                var u = new Error(NOT_FOUND_MSG); u.unreachable = true; return finish(u);
            }
            finish(new Error((body && body.error) || ('Laptop error ' + x.status)));
        };
        x.onerror = function () { var e = new Error(NOT_FOUND_MSG); e.unreachable = true; finish(e); };
        x.ontimeout = function () { var e = new Error(NOT_FOUND_MSG); e.unreachable = true; finish(e); };
        x.send();
    }

    /* ── browsing UI (reuses #view-browse, like the SMB browser) ──────────*/
    var pathStack = [];     // breadcrumb of folder paths, '' === library root
    var currentPath = '';   // folder on screen; the player returns here
    var backHandler = null;
    var listRequest = 0;    // drops a slow listing that the user already left

    function humanSize(n) {
        n = Number(n);
        if (!n || n < 0) return '';
        var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
        while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
        return (i === 0 ? n : n.toFixed(1)) + ' ' + u[i];
    }
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function finishList(ul) {
        UI.refreshFocusables();
        UI.focusOn(ul.firstElementChild);
    }

    /* Error row; OK/Enter on it retries the same folder. */
    function showError(path, msg) {
        var ul = document.getElementById('browse-list');
        if (!ul) return;
        ul.innerHTML = '';
        var li = document.createElement('li');
        li.dataset.dir = '0';
        li.className = 'laptop-error';
        li.innerHTML = '<span class="icon">!</span><span class="name">' + esc(msg) + '</span>' +
                       '<span class="meta">OK: retry · Back: return</span>';
        li.addEventListener('click', function () { render(path); });
        ul.appendChild(li);
        finishList(ul);
    }

    function render(path) {
        path = path || '';
        currentPath = path;
        UI.showView('view-browse');
        document.getElementById('browse-title').textContent = path ? path.split('/').pop() : 'Laptop';
        var ul = document.getElementById('browse-list');

        var ip = savedIp();
        if (!ip) {
            document.getElementById('browse-path').textContent = 'Laptop';
            dbg('no saved laptop IP');
            showError(path, NOT_FOUND_MSG);
            return;
        }
        document.getElementById('browse-path').textContent = 'Laptop (' + ip + ') /' + path;
        ul.innerHTML = '<li><span class="icon">…</span><span class="name">Loading…</span></li>';

        var request = ++listRequest;
        getJson(listUrl(ip, path), function (err, res) {
            if (request !== listRequest) return;   // user navigated away meanwhile
            if (err) { dbg('list ' + JSON.stringify(path) + ' failed: ' + err.message); showError(path, err.message); return; }
            ul.innerHTML = '';

            var entries = res.entries || [];
            var dirs = [], files = [];
            for (var i = 0; i < entries.length; i++) {
                if (!entries[i] || !entries[i].name) continue;
                (entries[i].isDir ? dirs : files).push(entries[i]);
            }

            // The folder's playable files → the playlist for next/prev/auto-play.
            // No subtitles: the laptop relays them over the sync link.
            var playlist = files.map(function (e) {
                return { uri: playUrl(ip, join(path, e.name)), title: e.name };
            });

            // ".." row to go up (except at root).
            if (pathStack.length > 0) {
                var up = document.createElement('li');
                up.dataset.dir = '1';
                up.innerHTML = '<span class="icon">↩</span><span class="name">..</span>';
                up.addEventListener('click', goUp);
                ul.appendChild(up);
            }

            dirs.forEach(function (e) {
                var li = document.createElement('li');
                li.dataset.dir = '1';
                li.innerHTML = '<span class="icon">📁</span><span class="name">' + esc(e.name) + '</span>';
                li.addEventListener('click', function () {
                    pathStack.push(path);
                    render(join(path, e.name));
                });
                ul.appendChild(li);
            });

            files.forEach(function (e, idx) {
                var li = document.createElement('li');
                li.dataset.dir = '0';
                li.innerHTML =
                    '<span class="icon">🎬</span>' +
                    '<span class="name">' + esc(e.name) + '</span>' +
                    '<span class="meta">' + humanSize(e.size) + '</span>';
                li.addEventListener('click', function () {
                    // Hand off to the player; release our Back handler so the
                    // player's own Back (exit) behaviour takes over.
                    teardownBack();
                    if (window.VlcApp && window.VlcApp.play) window.VlcApp.play('laptop', playlist, idx);
                });
                ul.appendChild(li);
            });

            // Movies the laptop left out because Wi-Fi can't carry their bitrate.
            var over = res.overLimit || [];
            if (over.length) {
                var note = document.createElement('li');
                note.dataset.dir = '0';
                note.className = 'laptop-note';
                note.innerHTML = '<span class="icon">i</span><span class="name">' +
                    (over.length === 1 ? '1 movie' : over.length + ' movies') + ' over ' +
                    esc(String(res.maxMbps || 25)) + ' Mbps not shown (too heavy for Wi-Fi). Play from USB.</span>';
                ul.appendChild(note);
            }

            if (!ul.children.length)
                ul.innerHTML = '<li><span class="icon">i</span><span class="name">Empty folder.</span></li>';

            finishList(ul);
        });
    }

    function goUp() {
        if (!pathStack.length) { exit(); return; }
        render(pathStack.pop());
    }
    function exit() {
        listRequest++;   // ignore any listing still in flight
        teardownBack();
        if (window.VlcApp && window.VlcApp.home) window.VlcApp.home();
        else UI.showView('view-home');
    }

    function setupBack() {
        if (backHandler) return;
        backHandler = Remote.push(function (code) {
            if (code === Remote.KEY.BACK) { goUp(); return true; }
            return false;   // arrows / Enter fall through to the app's focus system
        });
    }
    function teardownBack() {
        if (backHandler) { Remote.pop(backHandler); backHandler = null; }
    }

    /* Entry point from the home tile. Back is installed BEFORE the async
     * listing so it works on the loading and error screens too. */
    function openBrowser() {
        pathStack = [];
        setupBack();
        dbg('openBrowser ip=' + (savedIp() || '(none)'));
        render('');
    }

    /* Leaving the player shows the folder the movie was started from. */
    function reopen() {
        setupBack();
        render(currentPath);
    }

    return {
        openBrowser: openBrowser,
        reopen:      reopen,
        playUrl:     playUrl,
        listUrl:     listUrl,
        humanSize:   humanSize,
        NOT_FOUND_MSG: NOT_FOUND_MSG
    };
})();
