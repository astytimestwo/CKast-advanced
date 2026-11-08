const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LAPTOP_JS = path.join(__dirname, '../../tizen-web-vlc/js/laptop.js');

class FakeElement {
    constructor(tag) { this.tag = tag; this.dataset = {}; this.className = ''; this.textContent = ''; this.children = []; this.listeners = {}; this._html = ''; }
    get innerHTML() { return this._html; }
    set innerHTML(v) {
        this._html = v;
        // A non-empty string stands in for one placeholder row (Loading…, Empty folder.).
        this.children = v ? [Object.assign(new FakeElement('li'), { _html: v })] : [];
    }
    get firstElementChild() { return this.children[0] || null; }
    appendChild(el) { this.children.push(el); return el; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    click() { if (this.listeners.click) this.listeners.click(); }
}

function load({ ip = '192.168.1.20' } = {}) {
    const els = { 'browse-title': new FakeElement('h2'), 'browse-path': new FakeElement('p'), 'browse-list': new FakeElement('ul') };
    const xhrs = [], plays = [], remote = [], views = [];
    let homeCalls = 0;
    class XHR {
        constructor() { xhrs.push(this); this.status = 0; this.responseText = ''; }
        open(method, url) { this.method = method; this.url = url; }
        send() {}
        respond(status, body) { this.status = status; this.responseText = typeof body === 'string' ? body : JSON.stringify(body); this.onload(); }
    }
    const window = { VlcApp: { play: (origin, list, idx) => plays.push({ origin, list, idx }), home: () => { homeCalls++; } } };
    const ctx = vm.createContext({
        JSON, Math, Number, String, encodeURIComponent, window,
        XMLHttpRequest: XHR,
        document: { getElementById: id => els[id] || null, createElement: tag => new FakeElement(tag) },
        UI: { showView: v => views.push(v), refreshFocusables() {}, focusOn() {} },
        Remote: { KEY: { BACK: 10009 }, push: fn => { remote.unshift(fn); return fn; }, pop: fn => { remote.splice(remote.indexOf(fn), 1); } },
        CkastSync: { getSavedIp: () => ip }
    });
    vm.runInContext(fs.readFileSync(LAPTOP_JS, 'utf8'), ctx, { filename: 'laptop.js' });
    const list = els['browse-list'];
    return {
        Laptop: ctx.Laptop, els, list, xhrs, plays, remote, views,
        homeCalls: () => homeCalls,
        back: () => remote[0] && remote[0](10009),
        rows: () => list.children.map(li => ({ dir: li.dataset.dir, html: li.innerHTML }))
    };
}

test('play URL encodes each segment, keeps the folder levels and ends with the file name', () => {
    const { Laptop } = load();
    assert.equal(Laptop.playUrl('10.0.0.5', 'RE26.mkv'), 'http://10.0.0.5:8080/library/file/RE26.mkv');
    const url = Laptop.playUrl('10.0.0.5', 'Movies/Sci Fi & More/Dune #2 (2024) 100%.mkv');
    assert.equal(url, 'http://10.0.0.5:8080/library/file/Movies/Sci%20Fi%20%26%20More/Dune%20%232%20(2024)%20100%25.mkv');
    // The last path segment, decoded, is the exact file name (what player.js reports for audio matching).
    assert.equal(decodeURIComponent(url.split('?')[0].split('#')[0].split('/').pop()), 'Dune #2 (2024) 100%.mkv');
    assert.equal(Laptop.listUrl('10.0.0.5', 'Movies/Sci Fi'), 'http://10.0.0.5:8080/library/list?path=Movies%2FSci%20Fi');
    assert.equal(Laptop.listUrl('10.0.0.5', ''), 'http://10.0.0.5:8080/library/list?path=');
});

test('listing renders folders first with file sizes, and hands the folder playlist to the app', () => {
    const t = load();
    t.Laptop.openBrowser();
    assert.equal(t.xhrs.length, 1);
    assert.equal(t.xhrs[0].url, 'http://192.168.1.20:8080/library/list?path=');
    assert.equal(t.xhrs[0].timeout, 4000);
    t.xhrs[0].respond(200, { path: '/', entries: [
        { name: 'A.mkv', isDir: false, size: 18924126817 },
        { name: 'Movies', isDir: true },
        { name: 'B <x>.mp4', isDir: false, size: 1536 }
    ] });
    const rows = t.rows();
    assert.deepEqual(rows.map(r => r.dir), ['1', '0', '0']);
    assert.match(rows[0].html, /Movies/);
    assert.match(rows[1].html, /A\.mkv.*17\.6 GB/);
    assert.match(rows[2].html, /B &lt;x&gt;\.mp4.*1\.5 KB/);

    // Into the folder: Back row appears, files there form the playlist.
    t.list.children[0].click();
    assert.equal(t.xhrs[1].url, 'http://192.168.1.20:8080/library/list?path=Movies');
    t.xhrs[1].respond(200, { path: '/Movies', entries: [
        { name: 'Shows', isDir: true },
        { name: 'One.mkv', isDir: false, size: 1 },
        { name: 'Two Two.mkv', isDir: false, size: 2 }
    ] });
    assert.equal(t.els['browse-title'].textContent, 'Movies');
    assert.deepEqual(t.rows().map(r => r.dir), ['1', '1', '0', '0']);   // "..", Shows, One, Two
    assert.match(t.rows()[0].html, /\.\./);

    t.list.children[3].click();
    assert.equal(t.plays.length, 1);
    const { origin, list, idx } = t.plays[0];
    assert.equal(origin, 'laptop');
    assert.equal(idx, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(list)), [
        { uri: 'http://192.168.1.20:8080/library/file/Movies/One.mkv', title: 'One.mkv' },
        { uri: 'http://192.168.1.20:8080/library/file/Movies/Two%20Two.mkv', title: 'Two Two.mkv' }
    ]);
    assert.equal(t.remote.length, 0, 'Back handler released when playback starts');
});

test('movies over the bitrate cap are summed up in one last row that plays nothing', () => {
    const t = load();
    t.Laptop.openBrowser();
    t.xhrs[0].respond(200, { path: '/', entries: [{ name: 'Ok.mkv', isDir: false, size: 5 }],
        overLimit: [{ name: 'Odyssey.mkv', mbps: 68 }, { name: 'Dune.mkv', mbps: 70 }], maxMbps: 25 });
    const rows = t.rows();
    assert.equal(rows.length, 2);
    assert.match(rows[0].html, /Ok\.mkv/);
    assert.match(rows[1].html, /2 movies over 25 Mbps not shown .*Play from USB/);
    t.list.children[1].click();
    assert.equal(t.plays.length, 0);

    // Only heavy movies: the note replaces "Empty folder."; one movie reads singular.
    t.Laptop.openBrowser();
    t.xhrs[1].respond(200, { path: '/', entries: [], overLimit: [{ name: 'Odyssey.mkv', mbps: 68 }], maxMbps: 25 });
    assert.deepEqual(t.rows().map(r => /1 movie over 25 Mbps/.test(r.html)), [true]);
});

test('leaving the player reopens the folder the movie came from, with Back still working', () => {
    const t = load();
    t.Laptop.openBrowser();
    t.xhrs[0].respond(200, { path: '/', entries: [{ name: 'Movies', isDir: true }] });
    t.list.children[0].click();
    t.xhrs[1].respond(200, { path: '/Movies', entries: [{ name: 'One.mkv', isDir: false, size: 1 }] });
    t.list.children[1].click();                     // play One.mkv
    assert.equal(t.remote.length, 0);

    t.Laptop.reopen();                               // app's exitPlayer for origin 'laptop'
    assert.equal(t.xhrs[2].url, 'http://192.168.1.20:8080/library/list?path=Movies');
    t.xhrs[2].respond(200, { path: '/Movies', entries: [{ name: 'One.mkv', isDir: false, size: 1 }] });
    assert.equal(t.els['browse-title'].textContent, 'Movies');
    assert.equal(t.remote.length, 1, 'Back handler reinstalled');
    assert.equal(t.back(), true);                    // up to the root
    assert.equal(t.xhrs[3].url, 'http://192.168.1.20:8080/library/list?path=');
});

test('Back goes up a folder, then home', () => {
    const t = load();
    t.Laptop.openBrowser();
    t.xhrs[0].respond(200, { path: '/', entries: [{ name: 'Movies', isDir: true }] });
    t.list.children[0].click();
    t.xhrs[1].respond(200, { path: '/Movies', entries: [] });
    assert.match(t.rows()[0].html, /\.\./);   // ".." row, not "Empty folder."
    assert.equal(t.back(), true);
    assert.equal(t.xhrs[2].url, 'http://192.168.1.20:8080/library/list?path=');
    t.xhrs[2].respond(200, { path: '/', entries: [] });
    assert.match(t.rows()[0].html, /Empty folder/);
    assert.equal(t.back(), true);
    assert.equal(t.homeCalls(), 1);
    assert.equal(t.remote.length, 0);
});

test('shows the not-found help when no IP is saved, and retries on OK', () => {
    const t = load({ ip: '' });
    t.Laptop.openBrowser();
    assert.equal(t.xhrs.length, 0);
    assert.equal(t.list.children.length, 1);
    assert.ok(t.list.children[0].innerHTML.includes('Laptop not found. Start CKast on the laptop (start-advanced.bat)'));
    assert.equal(t.remote.length, 1, 'Back works on the error screen');
    t.list.children[0].click();   // retry
    assert.equal(t.xhrs.length, 0);
    assert.ok(t.list.children[0].innerHTML.includes('Laptop not found'));
});

test('shows the not-found help on XHR error or timeout, server error messages otherwise, and retry re-requests', () => {
    const t = load();
    t.Laptop.openBrowser();
    t.xhrs[0].onerror();
    assert.ok(t.list.children[0].innerHTML.includes('Laptop not found. Start CKast on the laptop (start-advanced.bat)'));
    t.list.children[0].click();
    assert.equal(t.xhrs.length, 2);
    t.xhrs[1].ontimeout();
    assert.ok(t.list.children[0].innerHTML.includes('Laptop not found'));
    t.list.children[0].click();
    t.xhrs[2].respond(500, { error: 'Library folder D:\\ckast_d is missing' });
    assert.ok(t.list.children[0].innerHTML.includes('Library folder D:\\ckast_d is missing'));
    assert.equal(t.back(), true);
    assert.equal(t.homeCalls(), 1);
});

test('a stale listing response is ignored after navigating away', () => {
    const t = load();
    t.Laptop.openBrowser();
    t.xhrs[0].respond(200, { path: '/', entries: [{ name: 'Movies', isDir: true }] });
    t.list.children[0].click();       // request 1: Movies
    t.back();                         // request 2: root again
    t.xhrs[2].respond(200, { path: '/', entries: [{ name: 'Root.mkv', isDir: false, size: 5 }] });
    t.xhrs[1].respond(200, { path: '/Movies', entries: [{ name: 'Late.mkv', isDir: false, size: 5 }] });
    assert.ok(t.rows().some(r => /Root\.mkv/.test(r.html)));
    assert.ok(!t.rows().some(r => /Late\.mkv/.test(r.html)));
});
