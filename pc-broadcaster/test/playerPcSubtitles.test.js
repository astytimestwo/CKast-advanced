const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRT = '1\n00:00:01,000 --> 00:00:20,000\nHello world\n';
const SRT_SDH = '1\n00:00:01,000 --> 00:00:20,000\n[MUSIC] Hello world\n';
const SRT_HI = '1\n00:00:01,000 --> 00:00:20,000\nनमस्ते\n';
const NATIVE = [
    { type: 'VIDEO', index: 0, extra_info: '{}' },
    { type: 'TEXT', index: 5, extra_info: '{"language":"eng","fourCC":"subrip"}' },
    { type: 'TEXT', index: 7, extra_info: '{"language":"ara","fourCC":"subrip"}' },
    { type: 'TEXT', index: 8, extra_info: '{"language":"hin"}' },
    { type: 'TEXT', index: 9, extra_info: '{"fourCC":"subrip"}' },
    { type: 'TEXT', index: 10, extra_info: 'TEXT/srt' },
    { type: 'TEXT', index: 11, extra_info: 'fre' }
];

// Loads the real TV player.js into a fake Tizen page with AVPlay stubbed.
function loadPlayer(subtitleLang) {
    let position = 2000, timerId = 0;
    const intervals = new Map();
    function element() { return { style: {}, firstChild: null, _text: '', get textContent() { return this.firstChild ? this.firstChild.textContent : this._text; }, set textContent(value) { this._text = value; this.firstChild = null; }, classList: { add() {}, remove() {}, contains() { return false; } }, appendChild(child) { this.firstChild = child; }, removeChild() { this.firstChild = null; }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080 }) }; }
    const overlay = element(), video = element();
    const av = new Proxy({ getCurrentTime: () => position, getDuration: () => 60000, getState: () => 'PLAYING', getTotalTrackInfo: () => NATIVE, getCurrentStreamInfo: () => [], prepareAsync: success => success() }, { get: (object, key) => object[key] || (() => {}) });
    const ctx = vm.createContext({ console, window: {}, webapis: { avplay: av },
        Settings: { get: key => key === 'subtitleLang' ? subtitleLang : undefined },
        document: { getElementById: id => id === 'subtitle-overlay' ? overlay : video, createElement: element },
        setInterval: fn => { intervals.set(++timerId, fn); return timerId; }, clearInterval: id => intervals.delete(id),
        setTimeout: () => ++timerId, clearTimeout: () => {}
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/player.js'), 'utf8'), ctx);
    const player = ctx.Player;
    player.open('http://example.invalid/movie.mkv', {});
    const shown = () => { [...intervals.values()].forEach(fn => fn()); return overlay.firstChild ? overlay.firstChild.textContent : ''; };
    const subs = () => JSON.parse(JSON.stringify(player.getTracks().subtitle));
    const active = () => subs().filter(track => track.active).map(track => track.name);
    return { player, shown, subs, active, seek: ms => { position = ms; } };
}
const opts = (key, lang, label, select) => ({ key, lang, label, select });

test('without PC tracks the CC menu lists only English, Hindi and unknown native tracks', () => {
    const tv = loadPlayer('off');
    assert.deepEqual(tv.subs().map(track => track.index), ['-1', 'embed:5', 'embed:8', 'embed:9', 'embed:10'].map(x => x === '-1' ? -1 : x));
});

test('PC tracks replace the native list, keep one entry per key, and follow the language preference', () => {
    const tv = loadPlayer('en');
    assert.equal(tv.player.loadPcSubtitle('movie.8.hin.srt', SRT_HI, opts('emb:8', 'hin', 'Hindi', false)), 1);
    assert.deepEqual(tv.active(), ['Off'], 'Hindi does not match an English preference');
    tv.player.loadPcSubtitle('movie.5.eng.srt', SRT, opts('emb:5', 'eng', 'English', false));
    assert.deepEqual(tv.active(), ['English']);
    assert.equal(tv.shown(), 'Hello world');
    tv.player.loadPcSubtitle('movie.6.eng.srt', SRT_SDH, opts('emb:6', 'eng', 'English SDH', false));
    assert.deepEqual(tv.active(), ['English'], 'a second English track does not take over');
    const list = tv.subs();
    assert.deepEqual(list.map(track => track.name), ['Off', 'Hindi', 'English', 'English SDH']);
    assert.deepEqual(list.slice(1).map(track => track.lang), ['hin', 'eng', 'eng']);
    assert.ok(!list.some(track => /embedded/.test(track.name)));

    // The user picks SDH; a re-send of English (e.g. after a reconnect) must not undo that.
    tv.player.setSubtitleTrack('ext:2');
    assert.equal(tv.shown(), '[MUSIC] Hello world');
    tv.player.loadPcSubtitle('movie.5.eng.srt', SRT, opts('emb:5', 'eng', 'English', false));
    assert.deepEqual(tv.active(), ['English SDH']);
    // Re-sending the showing track replaces its cues and keeps it on screen.
    tv.player.loadPcSubtitle('movie.6.eng.srt', SRT_SDH.replace('MUSIC', 'DOOR'), opts('emb:6', 'eng', 'English SDH', false));
    assert.deepEqual(tv.active(), ['English SDH']);
    assert.equal(tv.shown(), '[DOOR] Hello world');
    assert.equal(tv.subs().length, 4, 'same keys replace, never duplicate');

    // Off stays off when tracks are sent again for this movie.
    tv.player.setSubtitleTrack(-1);
    tv.player.loadPcSubtitle('movie.5.eng.srt', SRT, opts('emb:5', 'eng', 'English', false));
    assert.deepEqual(tv.active(), ['Off']);
});

test('auto preference picks the first PC track; off picks none; the delay covers every PC track', () => {
    const auto = loadPlayer('');
    auto.player.loadPcSubtitle('a.srt', SRT, opts('emb:5', 'eng', 'English', false));
    auto.player.loadPcSubtitle('b.srt', SRT_HI, opts('emb:8', 'hin', 'Hindi', false));
    assert.deepEqual(auto.active(), ['English']);
    assert.equal(auto.player.setPcSubtitleDelay(2), 2);
    assert.equal(auto.shown(), '', 'cue at 1-20 s is not showing yet at 2 s with a 2 s delay');
    auto.seek(4000); assert.equal(auto.shown(), 'Hello world');
    auto.player.setSubtitleTrack('ext:1');
    auto.seek(2500); assert.equal(auto.shown(), '', 'the Hindi track uses the same delay');
    auto.seek(3500); assert.equal(auto.shown(), 'नमस्ते');

    const hindi = loadPlayer('hi');
    hindi.player.loadPcSubtitle('a.srt', SRT, opts('emb:5', 'eng', 'English', false));
    hindi.player.loadPcSubtitle('b.srt', SRT_HI, opts('emb:8', 'hin', 'Hindi', false));
    assert.deepEqual(hindi.active(), ['Hindi'], 'hi matches hin');

    const off = loadPlayer('off');
    off.player.loadPcSubtitle('a.srt', SRT, opts('emb:5', 'eng', 'English', false));
    assert.deepEqual(off.active(), ['Off']);
    assert.deepEqual(off.subs().map(track => track.name), ['Off', 'English']);
});

test('manual and legacy sends are selected and replace each other under the manual key', () => {
    const tv = loadPlayer('off');
    tv.player.loadPcSubtitle('a.srt', SRT, opts('emb:5', 'eng', 'English', false));
    tv.player.setPcSubtitleDelay(3);
    tv.player.loadPcSubtitle('mine.srt', SRT_SDH);                    // legacy call: key 'manual', selected
    assert.deepEqual(tv.active(), ['PC: mine.srt']);
    assert.equal(tv.shown(), '[MUSIC] Hello world', 'a manual send resets the delay');
    tv.player.loadPcSubtitle('other.srt', SRT, opts('manual', '', 'PC: other.srt', true));
    assert.deepEqual(tv.subs().map(track => track.name), ['Off', 'English', 'PC: other.srt']);
    assert.deepEqual(tv.active(), ['PC: other.srt']);

    // A new movie starts clean.
    tv.player.open('http://example.invalid/next.mkv', {});
    assert.throws(() => tv.player.setPcSubtitleDelay(1), /Send an SRT/);
    assert.ok(tv.subs().some(track => track.index === 'embed:5'));
});
