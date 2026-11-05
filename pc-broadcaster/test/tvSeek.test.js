const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// app.js is one big IIFE that needs the whole DOM, so the test runs only its
// scrub section (from the "Fast seeking" banner to installMediaSessionHandlers)
// plus fmtTime, against stubbed Player / timers / DOM.
const APP = fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/app.js'), 'utf8');
function slice(from, to) {
    const a = APP.indexOf(from), b = APP.indexOf(to, a);
    assert.ok(a >= 0 && b > a, 'app.js section not found: ' + from);
    return APP.slice(a, b);
}
const SCRUB_SRC = slice('/* ── Fast seeking', 'function installMediaSessionHandlers');
const FMT_SRC = slice('function fmtTime(ms)', '/* ── Settings view');

function load({ duration = 3600000, now = 100000 } = {}) {
    let clock = 0, timers = [], nextId = 1;
    const seeks = [], bar = [];
    const el = { textContent: '', classList: { add() {}, remove() {}, toggle() {} } };
    const player = {
        pos: now, dur: duration,
        currentTime() { return this.pos; }, duration() { return this.dur; },
        seekTo(ms, cb) { seeks.push({ ms, cb }); }, seekRel(ms) { seeks.push({ rel: ms }); }
    };
    const ctx = vm.createContext({
        Math, Player: player, lastProgress: { time: now, duration },
        osdHideTimer: null, document: { getElementById: () => el },
        Date: { now: () => clock },
        setTimeout(fn, ms) { const id = nextId++; timers.push({ id, at: clock + ms, fn }); return id; },
        clearTimeout(id) { timers = timers.filter(t => t.id !== id); },
        updateProgress(t) { bar.push(t); }, showOSD() {}, flashOSD() {}
    });
    vm.runInContext(SCRUB_SRC + FMT_SRC, ctx);
    // Advance time; the playhead moves with it (the video keeps playing).
    function advance(ms) {
        const end = clock + ms;
        for (;;) {
            timers.sort((a, b) => a.at - b.at);
            const t = timers[0];
            if (!t || t.at > end) break;
            timers.shift(); player.pos += t.at - clock; clock = t.at; t.fn();
        }
        player.pos += end - clock; clock = end;
    }
    const run = code => vm.runInContext(code, ctx);
    return { ctx, player, seeks, bar, el, advance, run };
}

test('one forward press commits playhead-at-commit + 10 s and labels +00:10', () => {
    const tv = load({ now: 100000 });
    tv.run('scrubStep(+1, 10000)');
    assert.equal(tv.el.textContent, '+00:10');
    assert.equal(tv.bar.at(-1), 110000);           // preview = playhead + offset
    tv.advance(600);                                // quiet period; video plays on
    assert.equal(tv.seeks.length, 1);
    assert.equal(tv.seeks[0].ms, 100600 + 10000);
});

test('two quick presses jump +20 s from the playhead at commit', () => {
    const tv = load({ now: 50000 });
    tv.run('scrubStep(+1, 10000)'); tv.advance(200);
    tv.run('scrubStep(+1, 10000)');
    assert.equal(tv.el.textContent, '+00:20');
    tv.advance(600);
    assert.equal(tv.seeks.length, 1);
    assert.equal(tv.seeks[0].ms, 50800 + 20000);
});

test('backward press near the start clamps at 0, and forward after it still moves', () => {
    const tv = load({ now: 4000 });
    tv.run('scrubStep(-1, 10000)');
    assert.equal(tv.bar.at(-1), 0);
    tv.advance(600);
    assert.equal(tv.seeks[0].ms, 0);

    const tv2 = load({ now: 4000 });
    tv2.run('scrubStep(-1, 10000)'); tv2.run('scrubStep(-1, 10000)');
    tv2.run('scrubStep(+1, 10000)');                // no dead zone below 0
    tv2.advance(600);
    assert.equal(tv2.seeks[0].ms, 10000 + 600);
});

test('forward press near the end clamps at duration - 1 s', () => {
    const tv = load({ duration: 60000, now: 55000 });
    tv.run('scrubStep(+1, 10000)');
    tv.advance(600);
    assert.equal(tv.seeks[0].ms, 59000);
});

test('a press during an in-flight seek bases on the committed target', () => {
    const tv = load({ now: 100000 });
    tv.run('scrubStep(+1, 10000)'); tv.advance(600);
    assert.equal(tv.seeks[0].ms, 110600);
    // AVPlay still reports the pre-seek playhead while the seek settles.
    tv.advance(300);
    tv.run('scrubStep(+1, 10000)');
    assert.equal(tv.el.textContent, '+00:10');
    assert.equal(tv.bar.at(-1), 120600);
    tv.advance(600);
    assert.equal(tv.seeks[1].ms, 110600 + 10000);
    // Once the first seek's late callback fires it must not unfreeze the second.
    tv.seeks[0].cb();
    assert.equal(tv.run('scrub.waiting'), true);
});

test('back cancels without seeking, OK commits immediately, unknown duration seeks relatively', () => {
    const tv = load({ now: 100000 });
    tv.run('scrubStep(-1, 10000)');
    assert.equal(tv.el.textContent, '−00:10');
    tv.run('cancelScrub(true)'); tv.advance(1000);
    assert.equal(tv.seeks.length, 0);

    tv.run('scrubStep(+1, 10000)'); tv.advance(100);
    tv.run('commitScrub()');
    assert.equal(tv.seeks[0].ms, 100000 + 1100 + 10000);

    const live = load({ duration: 0 });
    live.ctx.lastProgress.duration = 0;
    live.run('scrubStep(+1, 10000)');
    assert.deepEqual(live.seeks, [{ rel: 10000 }]);
});

test('step math keeps the acceleration', () => {
    const tv = load({ now: 0, duration: 10800000 });
    const sizes = [1, 3, 4, 8, 9, 15, 16].map(n => tv.run(`scrubStepSize(${n}, 10800000, 10000)`));
    assert.deepEqual(sizes, [10000, 10000, 30000, 30000, 108000, 108000, 216000]);
    assert.equal(tv.run('scrubDeltaLabel(-20000)'), '−00:20');
});
