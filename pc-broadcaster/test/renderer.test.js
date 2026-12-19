// The desktop window: its structure and security, and what each part says
// for the states CKast can be in (renderer/js/model.mjs is pure, so the
// view logic is tested here in Node).
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rendererDir = path.join(__dirname, '../renderer');
const read = (file) => fs.readFileSync(path.join(rendererDir, file), 'utf8');
const load = (file) => import(require('node:url').pathToFileURL(path.join(rendererDir, file)).href);

function listFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? listFiles(full) : [full];
    });
}

function status(overrides = {}) {
    return {
        service: { state: 'running', port: 8080 },
        network: { port: 8080, addresses: [{ address: '192.168.1.23', interface: 'wlp2s0', primary: true }] },
        tv: { state: 'connected', everConnected: true, remoteAddress: '192.168.1.40', movie: null, laptop: null, tvApp: { features: ['pc-subtitle-tracks'], sendsSubtitleTracks: true } },
        player: { loaded: false, paused: true, audioDelay: 0, volume: 24, muted: false, audioTracks: [], selectedAudioTrackId: null, fileName: '' },
        subtitles: { available: false, delaySeconds: 0, autoSubtitles: { state: 'idle', tracks: [] }, laptopFindings: null },
        speedTest: { testing: false, result: null },
        mirror: { supported: false, running: false },
        libraryMovie: null,
        mediaRoot: '/home/sam/Videos/CKast',
        ...overrides
    };
}

function playing(overrides = {}, movie = {}) {
    const base = status();
    return status({
        tv: {
            ...base.tv,
            movie: { file: 'Salt.and.Tide.2023.1080p.WEB-DL.mkv', name: 'Salt.and.Tide.2023.1080p.WEB-DL.mkv', mediaId: 'tv:1', state: 'playing', seeking: false, buffering: false, position: 600, positionAt: 1000000, ...movie },
            laptop: { state: 'found', error: null }
        },
        player: { ...base.player, loaded: true, paused: false, fileName: 'Salt.and.Tide.2023.1080p.WEB-DL.mkv', duration: 7440, audioDelay: 0.04 },
        subtitles: { available: true, delaySeconds: 0, autoSubtitles: { state: 'done', tracks: [] }, laptopFindings: null },
        ...overrides
    });
}

// ------------------------------------------------------------ structure and security

test('the window has its sections, a booth card and live regions', () => {
    const html = read('index.html');
    for (const id of ['view-tonight', 'view-library', 'view-wifi', 'view-settings', 'view-mirror', 'view-blocked', 'booth', 'booth-lamp', 'booth-address', 'movie-sheet', 'toasts', 'announcer']) {
        assert.match(html, new RegExp(`id="${id}"`), id);
    }
    for (const route of ['tonight', 'library', 'wifi', 'settings', 'mirror']) assert.match(html, new RegExp(`href="#${route}"`));
    assert.match(html, /id="nav-mirror" hidden/, 'mirroring is hidden until the platform supports it');
    assert.match(html, /aria-live="polite"/);
    assert.match(html, /<script type="module" src="js\/app\.mjs"><\/script>/);
});

test('the content security policy is strict and nothing loads from the network', () => {
    const html = read('index.html');
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /style-src 'self'(;|$)/);
    assert.match(csp, /connect-src 'none'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
    for (const file of listFiles(rendererDir).filter((name) => /\.(html|css|mjs)$/.test(name))) {
        const source = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /(src|href)=["']https?:|url\(["']?https?:|@import/, path.relative(rendererDir, file));
    }
});

test('fonts are bundled with their license and loaded from the app itself', () => {
    const css = read('styles/tokens.css');
    const sources = [...css.matchAll(/url\('\.\.\/fonts\/([^']+)'\)/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(sources)].sort(), [
        'instrument-sans-latin-ext.woff2', 'instrument-sans-latin.woff2', 'instrument-serif-latin-ext.woff2', 'instrument-serif-latin.woff2'
    ]);
    for (const file of sources) assert.ok(fs.statSync(path.join(rendererDir, 'fonts', file)).size > 1000, file);
    assert.match(read('fonts/OFL.txt'), /SIL Open Font License/);
});

test('the renderer reaches CKast only through window.ckast and never parses HTML', () => {
    for (const file of listFiles(path.join(rendererDir, 'js'))) {
        const source = fs.readFileSync(file, 'utf8');
        const name = path.relative(rendererDir, file);
        assert.doesNotMatch(source, /require\(|ipcRenderer|\bfetch\(|XMLHttpRequest|new WebSocket|innerHTML|outerHTML|insertAdjacentHTML|eval\(/, name);
    }
    assert.match(read('js/app.mjs'), /window\.ckast/);
    // The demo bridge loads only in a plain browser asked for ?demo, never when the preload is there.
    assert.match(read('js/app.mjs'), /if \(window\.ckast\) return window\.ckast;[\s\S]*params\.has\('demo'\)/);
});

test('motion respects reduced motion and idle loops stop while the window is hidden', () => {
    const base = read('styles/base.css');
    const motion = read('js/motion.mjs');
    assert.match(base, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(base, /html\[data-hidden='true'\][\s\S]*animation-play-state: paused/);
    assert.match(read('styles/shell.css'), /prefers-reduced-motion: reduce[\s\S]*view-transition/);
    assert.match(motion, /prefers-reduced-motion: reduce/);
    assert.match(motion, /visibilitychange/);
    assert.match(motion, /iterations === Infinity/);
    assert.match(motion, /startViewTransition/);
    assert.match(read('js/gate.mjs'), /visibilitychange[\s\S]*animation\.pause\(\)/);
    assert.doesNotMatch(base + read('styles/tonight.css') + read('styles/shell.css'), /transition:\s*all/);
});

test('the visual identity is the dark booth: warm neutrals and one lamp accent', () => {
    const tokens = read('styles/tokens.css');
    assert.match(tokens, /color-scheme: dark/);
    assert.match(tokens, /--ink-1: #131211/);
    assert.match(tokens, /--lamp: #e9a94f/);
    assert.match(tokens, /--font-title: 'Instrument Serif'/);
    const all = listFiles(path.join(rendererDir, 'styles')).map((file) => fs.readFileSync(file, 'utf8')).join('\n');
    assert.doesNotMatch(all, /#[0-9a-f]{0,6}(8b5cf6|7c3aed|a855f7)|purple|violet/i, 'no purple gradients');
    assert.doesNotMatch(all, /backdrop-filter|text-shadow|filter:\s*blur/, 'no glass and no glows');
});

// ------------------------------------------------------------ formatting

test('numbers read the same way everywhere', async () => {
    const format = await load('js/format.mjs');
    assert.equal(format.clock(3733), '1:02:13');
    assert.equal(format.clock(48), '0:48');
    assert.equal(format.runtime(9960), '2 h 46 min');
    assert.equal(format.runtime(3600), '1 h');
    assert.equal(format.signedMs(40), '+40 ms');
    assert.equal(format.signedMs(-20), '−20 ms');
    assert.equal(format.signedSeconds(-0.5), '−0.5 s');
    assert.equal(format.mbps(62.4), '62 Mbps');
    assert.equal(format.mbps(9.84), '9.8 Mbps');
    assert.equal(format.plural(1, 'movie', 'movies'), '1 movie');
    assert.equal(format.channels(6), '5.1');
    assert.deepEqual(format.prettyTitle('The.Long.Dunes.2024.2160p.UHD.BluRay.REMUX.HDR.mkv'), { title: 'The Long Dunes', year: '2024' });
    assert.deepEqual(format.prettyTitle('Paper Lantern Night (2022) [720p].mp4'), { title: 'Paper Lantern Night', year: '2022' });
    assert.deepEqual(format.prettyTitle('Some_Home_Video.mkv'), { title: 'Some Home Video', year: '' });
});

// ------------------------------------------------------------ the TV link and the service

test('the booth card reads waiting, connected, reconnecting and a stopped service', async () => {
    const model = await load('js/model.mjs');
    assert.equal(model.connection(status({ tv: { state: 'waiting', everConnected: false } })).title, 'Waiting for the TV');
    assert.equal(model.connection(status()).title, 'TV connected');
    assert.equal(model.connection(status()).detail, 'TV at 192.168.1.40');
    assert.equal(model.connection(status({ tv: { state: 'reconnecting', everConnected: true } })).key, 'reconnecting');
    const busy = status({ service: { state: 'port-busy', port: 8080, busyBy: 'ckast' } });
    assert.deepEqual(model.connection(busy), { key: 'offline', title: 'Service stopped', detail: 'Port 8080 is in use', tone: 'bad' });
    assert.equal(model.primaryAddress(status()), '192.168.1.23');
});

test('port 8080 in use is explained plainly, with CKast in a terminal named as the usual cause', async () => {
    const model = await load('js/model.mjs');
    const terminal = model.service(status({ service: { state: 'port-busy', port: 8080, busyBy: 'ckast' } }));
    assert.equal(terminal.blocked, true);
    assert.equal(terminal.title, 'CKast is already running in a terminal');
    assert.match(terminal.body, /start-advanced\.sh[\s\S]*Ctrl\+C/);
    const other = model.service(status({ service: { state: 'port-busy', port: 8080, busyBy: 'other' } }));
    assert.equal(other.title, 'Another program is using port 8080');
    assert.equal(model.service(status()).blocked, false);
    assert.equal(model.nowPlaying(status({ service: { state: 'port-busy', port: 8080, busyBy: 'ckast' } })).phase, 'offline');
});

// ------------------------------------------------------------ now playing

test('now playing names the movie, moves its position only while it plays and says if the laptop has it', async () => {
    const model = await load('js/model.mjs');
    const now = 1000000 + 30000;
    const view = model.nowPlaying(playing(), now);
    assert.equal(view.phase, 'movie');
    assert.equal(view.title, 'Salt and Tide');
    assert.equal(view.year, '2023');
    assert.equal(view.position, 630);
    assert.equal(view.duration, 7440);
    assert.equal(view.stateLabel, 'Playing');
    assert.equal(view.match.state, 'found');
    assert.equal(view.running, true);

    const paused = model.nowPlaying(playing({}, { state: 'paused' }), now);
    assert.equal(paused.position, 600);
    assert.equal(paused.running, false);
    const buffering = model.nowPlaying(playing({}, { buffering: true }), now);
    assert.equal(buffering.stateLabel, 'Buffering');
    assert.equal(buffering.position, 600);

    assert.equal(model.nowPlaying(status()).phase, 'idle');
    assert.equal(model.nowPlaying(status({ tv: { state: 'waiting', everConnected: false } })).phase, 'waiting');
    // A TV that left long ago is not still "playing", whatever its last movie was.
    const gone = playing({ tv: { ...playing().tv, state: 'waiting' } });
    assert.equal(model.nowPlaying(gone, now).phase, 'waiting');
    assert.equal(model.gate(gone, now).mode, 'leader');
});

test('a missing laptop file is explained kindly, and two candidates are listed relative to the folder', async () => {
    const model = await load('js/model.mjs');
    const missing = playing({ tv: { ...playing().tv, laptop: { state: 'missing', error: 'No matching PC file for X', explanation: { reason: 'none', candidates: [] } } }, player: { ...playing().player, loaded: false, fileName: '' } });
    const match = model.laptopMatch(missing);
    assert.equal(match.state, 'missing');
    assert.equal(match.title, 'No matching laptop file');
    assert.match(match.detail, /exactly that file name in your movie folder[\s\S]*starts by itself/);

    const twins = playing({
        tv: { ...playing().tv, laptop: { state: 'missing', explanation: { reason: 'ambiguous', candidates: ['/home/sam/Videos/CKast/A.mkv', '/home/sam/Videos/CKast/Old/A.mkv'] } } },
        player: { ...playing().player, loaded: false, fileName: '' }
    });
    const ambiguous = model.laptopMatch(twins);
    assert.equal(ambiguous.title, 'Two laptop copies, so no sound yet');
    assert.deepEqual(ambiguous.candidates, ['A.mkv', 'Old/A.mkv']);

    const failed = model.laptopMatch(playing({ tv: { ...playing().tv, laptop: { state: 'failed', error: 'MPV exited before IPC was ready' } }, player: { ...playing().player, loaded: false } }));
    assert.equal(failed.state, 'failed');
    // MPV playing the same file name counts as found even before the ack arrives.
    const early = model.laptopMatch(playing({ tv: { ...playing().tv, laptop: { state: 'pending' } } }));
    assert.equal(early.state, 'found');
});

// ------------------------------------------------------------ lip sync

test('lip sync says which way the sound moved, in milliseconds and frames', async () => {
    const model = await load('js/model.mjs');
    assert.deepEqual(
        (({ value, label, framesLabel, direction }) => ({ value, label, framesLabel, direction }))(model.lipSync(0.04)),
        { value: '+40 ms', label: 'Sound plays 40 ms later', framesLabel: 'about one frame', direction: 'later' }
    );
    assert.equal(model.lipSync(-0.02).label, 'Sound plays 20 ms earlier');
    assert.equal(model.lipSync(-0.02).framesLabel, 'less than a frame');
    assert.equal(model.lipSync(0.125).framesLabel, 'about 3 frames');
    assert.equal(model.lipSync(0).label, 'Picture and sound together');
    assert.ok(Math.abs(model.lipSync(0.04).offsetFrames - 0.96) < 0.001);
    assert.equal(model.LIP_SYNC_STEP_MS, 10);
    assert.equal(model.LIP_SYNC_BIG_STEP_MS, 50);
    let history = [];
    for (let i = 0; i < 25; i++) history = model.pushLipSyncHistory(history, i * 10, i * 10 + 10);
    assert.equal(history.length, 20);
    assert.deepEqual(model.pushLipSyncHistory([10], 20, 20), [10]);
});

// ------------------------------------------------------------ subtitles

test('subtitle tracks show finding, sending, on the TV and failed', async () => {
    const model = await load('js/model.mjs');
    const tracks = [
        { key: 'emb:3', lang: 'eng', label: 'English', state: 'loaded', cueCount: 1500, error: null },
        { key: 'emb:4', lang: 'hin', label: 'Hindi', state: 'sending', cueCount: null, error: null },
        { key: 'emb:5', lang: 'eng', label: 'English SDH', state: 'failed', cueCount: null, error: 'TV did not confirm subtitles.' }
    ];
    const view = model.subtitles(playing({ subtitles: { available: true, delaySeconds: 1.5, autoSubtitles: { state: 'sending', tracks } } }));
    assert.equal(view.mode, 'tracks');
    assert.deepEqual(view.tracks.map((track) => [track.label, track.stateLabel, track.stage]), [
        ['English', 'On the TV', 'tv'], ['Hindi', 'Sending', 'wire'], ['English SDH', 'Didn’t load', 'failed']
    ]);
    assert.equal(view.delay.label, '+1.5 s');
    assert.equal(view.canSend, true);

    const collecting = model.subtitles(playing({ subtitles: { available: true, autoSubtitles: { state: 'collecting', tracks: [] } } }));
    assert.equal(collecting.mode, 'collecting');
    assert.match(collecting.message, /first look at a movie can take a minute/);

    const manual = model.subtitles(playing(), { name: 'Salt.en.srt', cueCount: 1200, mediaId: 'tv:1' });
    assert.equal(manual.tracks.at(-1).label, 'PC: Salt.en.srt');
});

test('a movie with only picture-based subtitles says why and what to do', async () => {
    const model = await load('js/model.mjs');
    const view = model.subtitles(playing({
        subtitles: {
            available: true, autoSubtitles: { state: 'none', tracks: [] },
            laptopFindings: { pictureStreams: [{ index: 3, codec: 'hdmv_pgs_subtitle', lang: 'eng' }, { index: 4, codec: 'hdmv_pgs_subtitle', lang: 'hin' }] }
        }
    }, { file: 'The.Long.Dunes.2024.2160p.UHD.BluRay.REMUX.mkv', name: 'The.Long.Dunes.2024.2160p.UHD.BluRay.REMUX.mkv' }));
    assert.equal(view.mode, 'picture-only');
    assert.deepEqual(view.pictureKinds, ['PGS']);
    assert.deepEqual(view.pictureLanguages, ['English', 'Hindi']);
    assert.equal(view.suggestion, 'The.Long.Dunes.2024.en.srt');
    assert.match(view.message, /pictures \(PGS\), so CKast can’t send them\. Save an English \.srt next to the movie as The\.Long\.Dunes\.2024\.en\.srt/);

    const none = model.subtitles(playing({ subtitles: { available: true, autoSubtitles: { state: 'none', tracks: [] }, laptopFindings: { pictureStreams: [] } } }));
    assert.equal(none.mode, 'none');
    const noFfmpeg = model.subtitles(playing({ subtitles: { available: true, autoSubtitles: { state: 'none', tracks: [] } } }), null,
        { items: [{ id: 'ffmpeg', found: false, label: 'FFmpeg' }, { id: 'mpv', found: true }, { id: 'ffprobe', found: true }] });
    assert.equal(noFfmpeg.mode, 'needs-ffmpeg');
});

test('subtitles explain an older TV app, a movie without a laptop copy and a reconnecting TV', async () => {
    const model = await load('js/model.mjs');
    const oldApp = playing();
    oldApp.tv.tvApp = { features: [], sendsSubtitleTracks: false };
    assert.equal(model.subtitles(oldApp).mode, 'manual-only');
    const noCopy = playing({ tv: { ...playing().tv, laptop: { state: 'missing', explanation: { reason: 'none', candidates: [] } } }, player: { ...playing().player, loaded: false, fileName: '' } });
    assert.equal(model.subtitles(noCopy).mode, 'no-copy');
    const away = playing({ tv: { ...playing().tv, state: 'reconnecting' } });
    assert.match(model.subtitles(away).message, /when it reconnects/);
    assert.equal(model.nextSubtitleDelay(59.95, 0.1), 60);
    assert.equal(model.nextSubtitleDelay(0.2, -0.1), 0.1);
    assert.equal(model.parseSubtitleDelay('−1,5 s'), -1.5);
    assert.equal(model.parseSubtitleDelay('61'), null);
    assert.equal(model.parseSubtitleDelay('soon'), null);
});

// ------------------------------------------------------------ laptop sound and the strip

test('the laptop sound mirrors the TV remote and lists the audio tracks', async () => {
    const model = await load('js/model.mjs');
    const sound = model.sound(playing({ player: { ...playing().player, volume: 24, muted: true, selectedAudioTrackId: 2,
        audioTracks: [{ id: 1, language: 'eng', codec: 'eac3', channels: 6 }, { id: 2, language: 'hin', title: 'Hindi dub', codec: 'aac', channels: 2 }] } }));
    assert.equal(sound.label, 'Playing on this laptop');
    assert.equal(sound.volumeLabel, 'Muted on the TV remote');
    assert.deepEqual(sound.tracks.map((track) => [track.label, track.selected]), [['English · 5.1 · E-AC-3', false], ['Hindi · Hindi dub · Stereo · AAC', true]]);
    assert.equal(model.sound(playing({}, { buffering: true })).label, 'Playing on this laptop');
    assert.equal(model.sound(status()).label, 'Not playing');
    assert.equal(model.sound(status()).canStop, false);
});

test('the film strip shows leader, runs with the TV and draws the lip-sync offset', async () => {
    const model = await load('js/model.mjs');
    assert.equal(model.gate(status({ tv: { state: 'waiting' } })).mode, 'leader');
    assert.equal(model.gate(status({ service: { state: 'port-busy', busyBy: 'ckast', port: 8080 } })).mode, 'off');
    const film = model.gate(playing(), 1000000);
    assert.equal(film.mode, 'film');
    assert.equal(film.running, true);
    assert.equal(film.sound, 'locked');
    assert.ok(Math.abs(film.offsetFrames - 0.96) < 0.001);
    const silent = model.gate(playing({ tv: { ...playing().tv, laptop: { state: 'missing' } }, player: { ...playing().player, loaded: false, fileName: '' } }));
    assert.equal(silent.sound, 'silent');
    assert.equal(silent.running, true, 'the TV picture still runs');
    assert.equal(model.gate(playing({}, { state: 'paused' })).running, false);
});

// ------------------------------------------------------------ library and Wi-Fi

test('the library keeps movies over the Wi-Fi limit, marked to play from USB', async () => {
    const model = await load('js/model.mjs');
    const library = { maxMbps: 25, items: [
        { id: 'a', fileName: 'Zebra.Crossing.2020.1080p.mkv', relativePath: 'Zebra.Crossing.2020.1080p.mkv', duration: 6000, picture: '1080p', mbps: 9.8, overLimit: false },
        { id: 'b', fileName: 'The.Long.Dunes.2024.2160p.REMUX.mkv', relativePath: '4K/The.Long.Dunes.2024.2160p.REMUX.mkv', duration: 9960, picture: '4K', mbps: 62.4, overLimit: true }
    ] };
    const all = model.libraryCards(library);
    assert.deepEqual(all.cards.map((card) => card.title), ['The Long Dunes', 'Zebra Crossing']);
    assert.deepEqual(all.counts, { all: 2, stream: 1, usb: 1 });
    assert.equal(all.cards[0].meta, '2 h 46 min · 4K · 62 Mbps');
    assert.deepEqual(model.libraryCards(library, { filter: 'usb' }).cards.map((card) => card.id), ['b']);
    assert.deepEqual(model.libraryCards(library, { filter: 'stream' }).cards.map((card) => card.id), ['a']);
    assert.deepEqual(model.libraryCards(library, { query: 'dunes 2024' }).cards.map((card) => card.id), ['b']);
    const usb = model.howToWatch(library.items[1], 25);
    assert.equal(usb.title, 'Play this one from USB');
    assert.match(usb.text, /62 Mbps[\s\S]*up to 25 Mbps[\s\S]*USB/);
    assert.match(model.howToWatch(library.items[0], 25).text, /choose Laptop and pick Zebra\.Crossing/);
    const pgs = model.movieSubtitles({ subtitles: { text: [], picture: [{ language: 'English', codec: 'hdmv_pgs_subtitle' }], external: [], sendable: false, pictureOnly: true } });
    assert.match(pgs.note, /Picture-based subtitles can’t be sent/);
});

test('the Wi-Fi check turns the TV result into plain words', async () => {
    const model = await load('js/model.mjs');
    const idle = model.speedTest(status(), 25);
    assert.equal(idle.phase, 'idle');
    assert.equal(idle.url, 'http://192.168.1.23:8080/speedtest');
    assert.equal(model.speedTest(status({ speedTest: { testing: true, multiConnection: true } })).phase, 'testing');
    const result = (single) => model.speedTest(status({ speedTest: { testing: false, result: { singleMbps: single, multiMbps: single * 1.5, at: 1000, from: '192.168.1.40' } } }), 25, 61000);
    const view = result(31.4);
    assert.equal(view.headline, 'Your TV can stream about 31 Mbps');
    assert.equal(view.verdict.tone, 'ok');
    assert.equal(view.multiLabel, 'With four connections at once: 47 Mbps');
    assert.equal(view.testedLabel, 'Tested 1 min ago from 192.168.1.40');
    assert.equal(result(48).verdict.tone, 'good');
    assert.equal(result(12).verdict.tone, 'bad');
});

test('missing playback tools say what is blocked and how to install them', async () => {
    const model = await load('js/model.mjs');
    const view = model.tools({
        ready: false, managed: false, install: { command: 'sudo apt install mpv ffmpeg', note: 'FFprobe comes with FFmpeg.' },
        items: [{ id: 'mpv', label: 'MPV', found: false, source: 'PATH' }, { id: 'ffmpeg', label: 'FFmpeg', found: true, path: '/usr/bin/ffmpeg' }, { id: 'ffprobe', label: 'FFprobe', found: false, source: 'FFPROBE_PATH' }]
    });
    assert.deepEqual(view.missingLabels, ['MPV', 'FFprobe']);
    assert.equal(view.soundBlocked, true);
    assert.equal(view.libraryBlocked, true);
    assert.equal(view.subtitlesLimited, false);
    assert.equal(view.command, 'sudo apt install mpv ffmpeg');
    assert.equal(view.rows[2].detail, 'Not found at FFPROBE_PATH');
    assert.equal(model.joinList(['MPV', 'FFmpeg', 'FFprobe']), 'MPV, FFmpeg and FFprobe');
    assert.equal(model.missingToolsSentence(view), 'MPV plays the movie’s sound; FFprobe reads movies and subtitles. Install them once, then press play on the TV.');
    const onlyProbe = model.tools({ items: [{ id: 'mpv', label: 'MPV', found: true }, { id: 'ffmpeg', label: 'FFmpeg', found: true }, { id: 'ffprobe', label: 'FFprobe', found: false }] });
    assert.equal(model.missingToolsSentence(onlyProbe), 'FFprobe reads movies and subtitles. Install it once, then check again.');
});

// ------------------------------------------------------------ demo mode

test('every demo scenario gives the window a complete, readable state', async () => {
    const { createDemoEngine, SCENARIOS } = await load('demo/demoEngine.mjs');
    const model = await load('js/model.mjs');
    for (const scenario of Object.keys(SCENARIOS)) {
        const engine = createDemoEngine({ scenario, platform: 'linux', now: () => 5000000 });
        const state = engine.getState();
        assert.equal(state.meta.demo, scenario);
        for (const view of [model.connection, model.service, model.nowPlaying, model.sound, model.gate, model.laptopMatch]) view(state.status, 5000000);
        model.subtitles(state.status, null, state.tools);
        model.libraryCards(state.library);
        model.speedTest(state.status, state.meta.maxMbps, 5000000);
        model.tools(state.tools);
        engine.dispose();
    }
});

test('the demo covers the states the owner asked to see', async () => {
    const { createDemoEngine } = await load('demo/demoEngine.mjs');
    const model = await load('js/model.mjs');
    const at = (scenario, now = 5000000) => createDemoEngine({ scenario, now: () => now }).getState();

    let time = 5000000;
    const tour = createDemoEngine({ scenario: 'tour', now: () => time });
    assert.equal(model.connection(tour.getStatus()).key, 'waiting');
    time += 4000;
    assert.equal(model.connection(tour.getStatus()).key, 'connected');
    time += 10000;
    const landed = model.subtitles(tour.getStatus());
    assert.deepEqual(landed.tracks.map((track) => track.state), ['loaded', 'loaded', 'loaded']);

    const playingState = at('playing');
    assert.deepEqual(model.subtitles(playingState.status).tracks.map((track) => track.lang), ['eng', 'eng', 'hin']);
    assert.equal(model.subtitles(at('picture-only').status).mode, 'picture-only');
    assert.equal(model.laptopMatch(at('no-match').status).state, 'missing');
    assert.ok(model.libraryCards(playingState.library).counts.usb >= 3);
    assert.equal(model.service(at('port-busy').status).kind, 'terminal');
    assert.equal(model.tools(at('missing-tools').tools).soundBlocked, true);
    assert.equal(model.speedTest(at('speed-result').status, 25, 5000000).phase, 'result');
});

test('demo actions behave like the service: lip sync, subtitles and tools', async () => {
    const { createDemoEngine } = await load('demo/demoEngine.mjs');
    const engine = createDemoEngine({ scenario: 'playing', now: () => 5000000 });
    const player = await engine.services.nudgeAudioDelay(0.01);
    assert.equal(player.audioDelay, 0.05);
    assert.equal((await engine.services.setAudioDelay(0)).audioDelay, 0);
    await assert.rejects(engine.services.setSubtitleDelay(61), /between -60 and 60/);
    await assert.rejects(engine.services.startMirror(), /only works on Windows/);
    await assert.rejects(engine.services.installTools(), /installed on this computer/);
    engine.dispose();
    const waiting = createDemoEngine({ scenario: 'waiting' });
    await assert.rejects(waiting.services.nudgeAudioDelay(0.01), /MPV is not running/);
    waiting.dispose();
});
