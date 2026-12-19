// Made-up but realistic CKast states for demo mode and the screenshots in
// docs/ui. The same engine runs behind Electron (CKAST_DEMO=1 npm start) and
// in a plain browser (renderer/index.html?demo=tour). No DOM, no Node.

const MAX_MBPS = 25;
const PORT = 8080;
const ROOTS = { linux: '/home/sam/Videos/CKast', win32: 'D:\\ckast_d', darwin: '/Users/sam/Movies/CKast' };
const ADDRESSES = [
    { address: '192.168.1.23', interface: 'wlp2s0', primary: true },
    { address: '192.168.1.31', interface: 'enp0s31f6', primary: false }
];
const TV_ADDRESS = '192.168.1.40';

const audio = (language, codec, channels, title = '') => ({ language, codec, channels, title });
const text = (language, title = '') => ({ language, title, codec: 'subrip' });
const pgs = (language) => ({ language, title: '', codec: 'hdmv_pgs_subtitle' });

// Fictional films; the frames are hand-drawn SVGs in demo/frames.
const MOVIES = [
    { id: 'salt', file: 'Salt.and.Tide.2023.1080p.WEB-DL.DDP5.1.mkv', folder: '', minutes: 124, w: 1920, h: 804, mbps: 9.8, codec: 'h264', frame: 'sea-dusk',
        audio: [audio('eng', 'eac3', 6), audio('hin', 'aac', 2, 'Hindi dub')], subs: [text('eng'), text('eng', 'SDH'), text('hin')] },
    { id: 'dunes', file: 'The.Long.Dunes.2024.2160p.UHD.BluRay.REMUX.HDR.mkv', folder: '4K', minutes: 166, w: 3840, h: 1606, mbps: 62.4, codec: 'hevc', frame: 'dunes',
        audio: [audio('eng', 'truehd', 8, 'Atmos'), audio('eng', 'ac3', 6, 'Commentary')], subs: [pgs('eng'), pgs('hin'), pgs('fre')] },
    { id: 'northern', file: 'Northern.Line.2021.1080p.BluRay.x265.mkv', folder: '', minutes: 112, w: 1920, h: 1080, mbps: 14.2, codec: 'hevc', frame: 'night-city',
        audio: [audio('eng', 'aac', 6)], subs: [text('eng')] },
    { id: 'monsoon', file: 'Monsoon.Letters.2019.1080p.WEB-DL.Hindi.mkv', folder: 'Hindi', minutes: 138, w: 1920, h: 800, mbps: 11.5, codec: 'h264', frame: 'monsoon',
        audio: [audio('hin', 'eac3', 6)], subs: [text('eng'), text('hin')] },
    { id: 'lanterns', file: 'Paper.Lantern.Night.2022.720p.WEBRip.mp4', folder: '', minutes: 98, w: 1280, h: 536, mbps: 4.1, codec: 'h264', frame: 'lanterns',
        audio: [audio('eng', 'aac', 2)], subs: [] , external: [{ fileName: 'Paper.Lantern.Night.2022.en.srt', language: 'English' }] },
    { id: 'harbour', file: 'Glass.Harbour.2020.2160p.HDR.WEB-DL.mkv', folder: '4K', minutes: 129, w: 3840, h: 1600, mbps: 38.6, codec: 'hevc', frame: 'harbour',
        audio: [audio('eng', 'eac3', 6)], subs: [text('eng'), text('spa')] },
    { id: 'orbit', file: 'The.Quiet.Orbit.2025.2160p.WEB-DL.DV.mkv', folder: '4K', minutes: 141, w: 3840, h: 2076, mbps: 24.1, codec: 'hevc', frame: 'orbit',
        audio: [audio('eng', 'eac3', 6)], subs: [text('eng'), text('hin')] },
    { id: 'kites', file: 'Kites.Over.Jaipur.2018.1080p.BluRay.mkv', folder: 'Hindi', minutes: 151, w: 1920, h: 1080, mbps: 8.9, codec: 'h264', frame: 'kites',
        audio: [audio('hin', 'dts', 6)], subs: [text('eng')] },
    { id: 'shimla', file: 'Last.Train.to.Shimla.2017.1080p.mkv', folder: 'Hindi', minutes: 132, w: 1920, h: 1036, mbps: 10.2, codec: 'h264', frame: 'mountain-rail',
        audio: [audio('hin', 'ac3', 6)], subs: [text('eng'), text('hin')] },
    { id: 'ember', file: 'Ember.Street.2023.2160p.UHD.BluRay.REMUX.mkv', folder: '4K', minutes: 118, w: 3840, h: 1600, mbps: 54.0, codec: 'hevc', frame: 'ember-street',
        audio: [audio('eng', 'truehd', 8)], subs: [pgs('eng')] },
    { id: 'keeper', file: 'The.Keeper.of.Kanyakumari.2016.1080p.mkv', folder: '', minutes: 109, w: 1920, h: 1080, mbps: 7.6, codec: 'h264', frame: 'lighthouse',
        audio: [audio('tam', 'aac', 6), audio('hin', 'aac', 2)], subs: [text('eng')] },
    { id: 'spiti', file: 'Blue.Hour.in.Spiti.2021.1080p.mkv', folder: '', minutes: 120, w: 1920, h: 1080, mbps: 12.8, codec: 'h264', frame: 'snow-peaks',
        audio: [audio('hin', 'aac', 2)], subs: [] },
    { id: 'coorg', file: 'Fireflies.of.Coorg.2020.720p.mkv', folder: '', minutes: 104, w: 1280, h: 720, mbps: 5.2, codec: 'h264', frame: 'fireflies',
        audio: [audio('kan', 'aac', 2)], subs: [text('eng')] },
    { id: 'deep', file: 'Deep.Water.Light.2024.2160p.UHD.BluRay.REMUX.DV.mkv', folder: '4K', minutes: 134, w: 3840, h: 2160, mbps: 71.3, codec: 'hevc', frame: 'underwater',
        audio: [audio('eng', 'truehd', 8, 'Atmos')], subs: [pgs('eng'), text('eng', 'Forced')] }
];

function pictureLabel(w, h) {
    if (w >= 3200 || h >= 2000) return '4K';
    if (w >= 1800 || h >= 1000) return '1080p';
    if (w >= 1200 || h >= 700) return '720p';
    return 'SD';
}

const LANGUAGE = { eng: 'English', hin: 'Hindi', fre: 'French', spa: 'Spanish', tam: 'Tamil', kan: 'Kannada' };

function libraryItem(movie, platform) {
    const separator = platform === 'win32' ? '\\' : '/';
    const relativePath = (movie.folder ? movie.folder + separator : '') + movie.file;
    const duration = movie.minutes * 60;
    const text = movie.subs.filter((track) => track.codec !== 'hdmv_pgs_subtitle').map((track) => ({ language: LANGUAGE[track.language] || '', title: track.title, codec: track.codec }));
    const picture = movie.subs.filter((track) => track.codec === 'hdmv_pgs_subtitle').map((track) => ({ language: LANGUAGE[track.language] || '', title: '', codec: track.codec }));
    const external = movie.external || [];
    const sendable = text.some((track) => /English|Hindi/.test(track.language)) || external.length > 0;
    return {
        id: movie.id,
        title: movie.file.replace(/\.[a-z0-9]+$/i, ''),
        fileName: movie.file,
        relativePath,
        folder: movie.folder,
        duration,
        width: movie.w,
        height: movie.h,
        picture: pictureLabel(movie.w, movie.h),
        videoCodec: movie.codec,
        sizeBytes: Math.round(movie.mbps * 1e6 / 8 * duration),
        mbps: movie.mbps,
        overLimit: movie.mbps > MAX_MBPS,
        audioTracks: movie.audio.map((track) => ({ language: LANGUAGE[track.language] || track.language, codec: track.codec, channels: track.channels })),
        subtitles: { text, picture, external, sendable, pictureOnly: picture.length > 0 && !sendable },
        hasPreview: true,
        artwork: 'demo/frames/' + movie.frame + '.svg',
        modifiedAt: 0
    };
}

function playerTracks(movie) {
    return movie.audio.map((track, index) => ({
        id: index + 1, language: track.language, title: track.title, codec: track.codec, channels: track.channels, selected: index === 0
    }));
}

function subtitleTrack(key, lang, label, state) {
    return { key, lang, label, state, cueCount: state === 'loaded' ? 1400 + label.length * 37 : null, error: null };
}

// ------------------------------------------------------------- scenarios

export const SCENARIOS = {
    tour: 'Starts waiting, then the TV connects and a movie plays',
    waiting: 'Waiting for the TV',
    connected: 'TV connected, no movie open',
    playing: 'Playing, English and Hindi subtitles on the TV',
    sending: 'Playing while a subtitle track goes to the TV',
    'picture-only': 'A 4K remux with only picture-based subtitles',
    'no-match': 'The TV plays a USB movie the laptop does not have',
    'two-copies': 'Two laptop files could be the TV movie',
    reconnecting: 'The TV dropped off Wi-Fi a moment ago',
    'port-busy': 'Port 8080 is taken by CKast in a terminal',
    'port-other': 'Port 8080 is taken by another program',
    'missing-tools': 'MPV, FFmpeg and FFprobe are not installed',
    'speed-testing': 'The TV is running the Wi-Fi check',
    'speed-result': 'A Wi-Fi check result',
    'empty-library': 'An empty movie folder'
};

function movieById(id) {
    return MOVIES.find((movie) => movie.id === id);
}

function baseWorld(platform, now) {
    return {
        service: { state: 'running', port: PORT, busyBy: null, error: null },
        tv: { state: 'waiting', everConnected: false, connectedAt: null, droppedAt: null, sendsSubtitleTracks: true },
        movie: null,
        laptop: null,
        player: { loaded: false, paused: true, audioDelay: 0, volume: 24, muted: false, tracks: [], selectedId: null, movieId: null },
        subtitles: { state: 'idle', tracks: [], delaySeconds: 0, findings: null, error: null },
        speedTest: { testing: false, multiConnection: false, result: null },
        tools: {
            managed: platform === 'win32', ready: true, missing: [],
            items: [
                { id: 'mpv', label: 'MPV', purpose: 'Plays the movie’s sound on this laptop', found: true, path: platform === 'win32' ? 'C:\\Users\\sam\\AppData\\Local\\CKast\\tools\\mpv\\mpv.exe' : '/usr/bin/mpv', source: platform === 'win32' ? 'CKast' : 'PATH' },
                { id: 'ffmpeg', label: 'FFmpeg', purpose: 'Reads subtitles inside movies and makes thumbnails', found: true, path: platform === 'win32' ? 'C:\\Users\\sam\\AppData\\Local\\CKast\\tools\\ffmpeg\\ffmpeg.exe' : '/usr/bin/ffmpeg', source: platform === 'win32' ? 'CKast' : 'PATH' },
                { id: 'ffprobe', label: 'FFprobe', purpose: 'Reads each movie’s runtime, tracks and size', found: true, path: platform === 'win32' ? 'C:\\Users\\sam\\AppData\\Local\\CKast\\tools\\ffmpeg\\ffprobe.exe' : '/usr/bin/ffprobe', source: platform === 'win32' ? 'CKast' : 'PATH' }
            ],
            install: platform === 'linux'
                ? { distro: 'Ubuntu', command: 'sudo apt install mpv ffmpeg', note: 'FFprobe comes with FFmpeg.' }
                : { distro: '', command: '', note: platform === 'win32' ? 'CKast downloads checked copies from their publishers. No admin rights needed.' : '' },
            phase: 'idle', progress: 0, error: null, checkedAt: now
        },
        library: { root: ROOTS[platform] || ROOTS.linux, scanning: false, errors: [], items: MOVIES.map((movie) => libraryItem(movie, platform)) },
        preferences: { launchAtSignIn: false },
        mirror: { running: false, targetSeconds: 2.5 },
        timeline: []
    };
}

function connect(world, now) {
    world.tv = { ...world.tv, state: 'connected', everConnected: true, connectedAt: now, droppedAt: null };
}

function openMovie(world, id, now, { state = 'playing', position = 0, laptop = 'found', explanation = null, fileName = null } = {}) {
    const movie = movieById(id);
    world.movie = {
        id, fileName: fileName || movie.file, mediaId: 'tv-demo:' + id, revision: 12,
        state, position, positionAt: now, seeking: false, buffering: false
    };
    world.laptop = { state: laptop, error: laptop === 'failed' ? 'MPV exited before IPC was ready' : null, explanation };
    if (laptop === 'found') {
        world.player = { ...world.player, loaded: true, paused: state !== 'playing', tracks: playerTracks(movie), selectedId: 1, movieId: id };
    } else {
        world.player = { ...world.player, loaded: false, paused: true, tracks: [], selectedId: null, movieId: null };
    }
}

function buildWorld(name, platform, now) {
    const world = baseWorld(platform, now);
    switch (name) {
    case 'waiting':
        break;
    case 'connected':
        connect(world, now - 40000);
        break;
    case 'playing':
        connect(world, now - 600000);
        openMovie(world, 'salt', now, { position: 3733 });
        world.player.audioDelay = 0.04;
        world.subtitles = { ...world.subtitles, state: 'done', tracks: [
            subtitleTrack('emb:3', 'eng', 'English', 'loaded'),
            subtitleTrack('emb:4', 'eng', 'English SDH', 'loaded'),
            subtitleTrack('emb:5', 'hin', 'Hindi', 'loaded')
        ] };
        break;
    case 'sending':
        connect(world, now - 20000);
        openMovie(world, 'monsoon', now, { position: 46 });
        world.subtitles = { ...world.subtitles, state: 'sending', tracks: [
            subtitleTrack('emb:2', 'eng', 'English', 'loaded'),
            subtitleTrack('emb:3', 'hin', 'Hindi', 'sending'),
            subtitleTrack('side:Hindi/Monsoon.Letters.2019.hi.srt', 'hin', 'Hindi · Monsoon.Letters.2019.hi', 'queued')
        ] };
        break;
    case 'picture-only':
        connect(world, now - 300000);
        openMovie(world, 'dunes', now, { position: 1520, fileName: movieById('dunes').file });
        world.subtitles = { ...world.subtitles, state: 'none', tracks: [], findings: {
            moviePath: '', textTracks: 0, sidecars: 0, at: now,
            pictureStreams: [
                { index: 3, codec: 'hdmv_pgs_subtitle', lang: 'eng' },
                { index: 4, codec: 'hdmv_pgs_subtitle', lang: 'hin' },
                { index: 5, codec: 'hdmv_pgs_subtitle', lang: 'fre' }
            ]
        } };
        break;
    case 'no-match':
        connect(world, now - 120000);
        openMovie(world, 'northern', now, { position: 812, laptop: 'missing', explanation: { reason: 'none', candidates: [] }, fileName: 'Midnight.Ferry.2022.1080p.BluRay.mkv' });
        world.subtitles = { ...world.subtitles, state: 'none', tracks: [] };
        break;
    case 'two-copies':
        connect(world, now - 120000);
        openMovie(world, 'northern', now, {
            position: 95, laptop: 'missing', fileName: 'Northern.Line.2021.1080p.BluRay.x265.mkv',
            explanation: { reason: 'ambiguous', candidates: [
                ROOTS[platform] + (platform === 'win32' ? '\\' : '/') + 'Northern.Line.2021.1080p.BluRay.x265.mkv',
                ROOTS[platform] + (platform === 'win32' ? '\\Old\\' : '/Old/') + 'Northern.Line.2021.1080p.BluRay.x265.mkv'
            ] }
        });
        world.subtitles = { ...world.subtitles, state: 'none', tracks: [] };
        break;
    case 'reconnecting':
        connect(world, now - 900000);
        openMovie(world, 'kites', now - 8000, { position: 5120 });
        world.tv = { ...world.tv, state: 'reconnecting', droppedAt: now - 8000 };
        world.subtitles = { ...world.subtitles, state: 'done', tracks: [subtitleTrack('emb:3', 'eng', 'English', 'loaded')] };
        break;
    case 'port-busy':
        world.service = { state: 'port-busy', port: PORT, busyBy: 'ckast', error: null };
        break;
    case 'port-other':
        world.service = { state: 'port-busy', port: PORT, busyBy: 'other', error: null };
        break;
    case 'missing-tools':
        world.tools = {
            ...world.tools, ready: false, missing: ['mpv', 'ffmpeg', 'ffprobe'],
            items: world.tools.items.map((item) => ({ ...item, found: false, path: '' }))
        };
        world.library = { ...world.library, items: [] };
        connect(world, now - 60000);
        openMovie(world, 'salt', now, { position: 12, laptop: 'failed' });
        world.subtitles = { ...world.subtitles, state: 'none', tracks: [] };
        break;
    case 'speed-testing':
        connect(world, now - 60000);
        world.speedTest = { testing: true, multiConnection: true, result: null, startedAt: now - 16000 };
        break;
    case 'speed-result':
        connect(world, now - 60000);
        world.speedTest = { testing: false, multiConnection: false, result: { singleMbps: 31.4, multiMbps: 48.2, at: now - 180000, from: TV_ADDRESS } };
        break;
    case 'empty-library':
        world.library = { ...world.library, items: [] };
        break;
    case 'tour':
    default: {
        // A movie night in 13 seconds.
        const at = (ms, apply) => world.timeline.push({ at: now + ms, apply });
        at(3500, (w, t) => connect(w, t));
        at(6000, (w, t) => {
            openMovie(w, 'salt', t, { state: 'paused', position: 0, laptop: 'pending' });
            w.subtitles = { ...w.subtitles, state: 'collecting', tracks: [] };
        });
        at(7200, (w, t) => {
            openMovie(w, 'salt', t, { state: 'paused', position: 0, laptop: 'found' });
            w.subtitles = { ...w.subtitles, state: 'collecting', tracks: [] };
        });
        at(8000, (w, t) => {
            w.movie = { ...w.movie, state: 'playing', position: 0.4, positionAt: t };
            w.player = { ...w.player, paused: false };
            w.subtitles = { ...w.subtitles, state: 'sending', tracks: [
                subtitleTrack('emb:3', 'eng', 'English', 'sending'),
                subtitleTrack('emb:4', 'eng', 'English SDH', 'queued'),
                subtitleTrack('emb:5', 'hin', 'Hindi', 'queued')
            ] };
        });
        const land = (index, next) => (w) => {
            const tracks = w.subtitles.tracks.map((track, i) => {
                if (i === index) return subtitleTrack(track.key, track.lang, track.label, 'loaded');
                if (i === next) return { ...track, state: 'sending' };
                return track;
            });
            w.subtitles = { ...w.subtitles, tracks, state: next === null ? 'done' : 'sending' };
        };
        at(9600, land(0, 1));
        at(11200, land(1, 2));
        at(12800, land(2, null));
        break;
    }
    }
    if (name !== 'playing' && name !== 'tour' && world.player.loaded) world.player.audioDelay = world.player.audioDelay || 0;
    return world;
}

// ------------------------------------------------------------- engine

export function createDemoEngine({ scenario = 'tour', platform = 'linux', now = () => Date.now(), copy = null } = {}) {
    const listeners = { status: new Set(), library: new Set(), tools: new Set() };
    const emit = (event) => listeners[event].forEach((listener) => { try { listener(); } catch (_) { /* ignore */ } });
    let name = SCENARIOS[scenario] ? scenario : 'tour';
    let world = buildWorld(name, platform, now());
    const timers = new Set();
    const later = (ms, fn) => {
        const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
        timers.add(timer);
    };

    function advance() {
        const current = now();
        const due = world.timeline.filter((event) => event.at <= current);
        if (!due.length) return;
        world.timeline = world.timeline.filter((event) => event.at > current);
        due.sort((a, b) => a.at - b.at).forEach((event) => event.apply(world, event.at));
    }

    function libraryView() {
        const items = world.library.items;
        return {
            root: world.library.root,
            revision: 1,
            scanning: world.library.scanning,
            errors: world.library.errors.slice(),
            maxMbps: MAX_MBPS,
            items: items.map((item) => ({ ...item })),
            counts: { total: items.length, streamable: items.filter((item) => !item.overLimit).length, usbOnly: items.filter((item) => item.overLimit).length }
        };
    }

    function toolsView() {
        return { ...world.tools, items: world.tools.items.map((item) => ({ ...item })) };
    }

    function getStatus() {
        advance();
        const current = now();
        const movieDef = world.movie ? movieById(world.movie.id) : null;
        const library = world.library.items;
        const libraryMovie = movieDef && world.laptop && world.laptop.state === 'found'
            ? library.find((item) => item.id === movieDef.id) || null
            : (movieDef && world.movie.fileName === movieDef.file ? library.find((item) => item.id === movieDef.id) || null : null);
        const tv = {
            state: world.tv.state,
            everConnected: world.tv.everConnected,
            connections: world.tv.everConnected ? 1 : 0,
            remoteAddress: world.tv.everConnected ? TV_ADDRESS : '',
            connectedAt: world.tv.state === 'connected' ? world.tv.connectedAt : null,
            lastMessageAt: world.tv.state === 'connected' ? current - 400 : null,
            droppedAt: world.tv.droppedAt,
            tvApp: { features: world.tv.sendsSubtitleTracks ? ['pc-subtitle-tracks'] : [], sendsSubtitleTracks: world.tv.sendsSubtitleTracks },
            movie: world.movie ? {
                file: world.movie.fileName,
                name: world.movie.fileName,
                mediaId: world.movie.mediaId,
                state: world.movie.state,
                seeking: world.movie.seeking,
                buffering: world.movie.buffering,
                position: world.movie.position,
                positionAt: world.movie.positionAt,
                revision: world.movie.revision
            } : null,
            laptop: world.movie ? { state: world.laptop.state, error: world.laptop.error, at: current, explanation: world.laptop.explanation || undefined } : null,
            telemetry: null
        };
        const elapsed = world.movie && world.movie.state === 'playing' ? (current - world.movie.positionAt) / 1000 : 0;
        const player = world.player;
        return {
            at: current,
            service: { ...world.service },
            network: { port: PORT, addresses: ADDRESSES.map((entry) => ({ ...entry })) },
            tv,
            libraryMovie: libraryMovie ? { ...libraryMovie } : null,
            player: {
                running: player.loaded,
                loaded: player.loaded,
                paused: player.paused,
                fileName: player.loaded && movieDef ? movieDef.file : '',
                timePos: player.loaded && world.movie ? world.movie.position + elapsed : 0,
                duration: player.loaded && movieDef ? movieDef.minutes * 60 : 0,
                volume: player.volume,
                muted: player.muted,
                audioDelay: player.audioDelay,
                audioTracks: player.tracks.map((track) => ({ ...track, selected: track.id === player.selectedId })),
                selectedAudioTrackId: player.selectedId,
                error: null
            },
            subtitles: {
                delaySeconds: world.subtitles.delaySeconds,
                mediaId: world.movie ? world.movie.mediaId : null,
                connected: world.tv.state === 'connected',
                movie: world.movie ? world.movie.fileName : null,
                available: !!(world.movie && world.tv.state === 'connected'),
                autoSubtitles: { state: world.subtitles.state, error: world.subtitles.error, tracks: world.subtitles.tracks.map((track) => ({ ...track })) },
                laptopFindings: world.subtitles.findings
            },
            speedTest: {
                testing: world.speedTest.testing,
                connections: world.speedTest.testing ? 4 : 0,
                multiConnection: world.speedTest.multiConnection,
                startedAt: world.speedTest.startedAt || null,
                from: world.speedTest.testing ? TV_ADDRESS : '',
                result: world.speedTest.result ? { ...world.speedTest.result } : null
            },
            mirror: { supported: platform === 'win32', running: world.mirror.running, targetSeconds: world.mirror.targetSeconds },
            mediaRoot: world.library.root
        };
    }

    function getState() {
        return {
            meta: { platform, version: '1.0.2', demo: name, port: PORT, maxMbps: MAX_MBPS },
            status: getStatus(),
            library: libraryView(),
            tools: toolsView(),
            preferences: { ...world.preferences, libraryRoot: world.library.root }
        };
    }

    const requireMovie = () => {
        if (!world.movie || world.tv.state !== 'connected') throw new Error('Open a movie in the TV app and connect PC Audio first.');
    };
    const requirePlayer = () => {
        if (!world.player.loaded) throw new Error('MPV is not running. Open a media file first.');
    };
    const pause = (ms) => new Promise((resolve) => later(ms, resolve));

    const services = {
        getState: async () => getState(),
        retryService: async () => {
            world.service = { ...world.service, state: 'starting' };
            emit('status');
            await pause(700);
            world.service = { state: 'running', port: PORT, busyBy: null, error: null };
            emit('status');
            return { ...world.service };
        },
        stopPlayer: async () => {
            world.player = { ...world.player, loaded: false, paused: true };
            return true;
        },
        setAudioTrack: async (audioTrackId) => {
            requirePlayer();
            const id = Number(audioTrackId);
            if (!world.player.tracks.some((track) => track.id === id)) throw new Error('Audio track ' + id + ' is not available');
            world.player = { ...world.player, selectedId: id };
            return getStatus().player;
        },
        setAudioDelay: async (delaySeconds) => {
            requirePlayer();
            const value = Math.max(-2, Math.min(10, Number(delaySeconds)));
            if (!Number.isFinite(value)) throw new Error('Lip sync must be a number.');
            world.player = { ...world.player, audioDelay: Math.round(value * 1000) / 1000 };
            return getStatus().player;
        },
        nudgeAudioDelay: async (deltaSeconds) => {
            requirePlayer();
            const value = Math.max(-2, Math.min(10, world.player.audioDelay + Number(deltaSeconds)));
            world.player = { ...world.player, audioDelay: Math.round(value * 1000) / 1000 };
            return getStatus().player;
        },
        chooseAndSendSubtitle: async () => {
            requireMovie();
            await pause(900);
            const stem = world.movie.fileName.replace(/\.[a-z0-9]+$/i, '');
            return { name: stem.replace(/\.(\d{3,4}p|WEB|BluRay|UHD).*$/i, '') + '.en.srt', cueCount: 1532 };
        },
        setSubtitleDelay: async (delaySeconds) => {
            const value = Number(delaySeconds);
            if (!Number.isFinite(value) || Math.abs(value) > 60) throw new Error('Subtitle delay must be between -60 and 60 seconds.');
            requireMovie();
            await pause(250);
            world.subtitles = { ...world.subtitles, delaySeconds: Math.round(value * 1000) / 1000 };
            return { delaySeconds: world.subtitles.delaySeconds };
        },
        scanLibrary: async () => {
            if (!world.tools.items.find((item) => item.id === 'ffprobe').found) {
                throw new Error('CKast needs FFprobe to read your movies. See Settings → Playback tools.');
            }
            world.library = { ...world.library, scanning: true };
            emit('library');
            await pause(1400);
            world.library = { ...world.library, scanning: false };
            emit('library');
            return libraryView();
        },
        chooseLibraryRoot: async () => libraryView(),
        openLibraryRoot: async () => true,
        revealLibraryItem: async (id) => {
            if (!world.library.items.some((item) => item.id === id)) throw new Error('That movie is no longer in your movie folder.');
            return true;
        },
        setLaunchAtSignIn: async (enabled) => {
            world.preferences = { ...world.preferences, launchAtSignIn: enabled === true };
            return { ...world.preferences, libraryRoot: world.library.root };
        },
        checkTools: async () => {
            await pause(500);
            world.tools = { ...world.tools, checkedAt: now() };
            emit('tools');
            return toolsView();
        },
        installTools: async () => {
            if (platform !== 'win32') throw new Error('CKast uses the MPV and FFmpeg installed on this computer.');
            for (const [phase, progress] of [['downloading', 0.3], ['verifying', 0.7], ['installing', 0.9]]) {
                world.tools = { ...world.tools, phase, progress };
                emit('tools');
                await pause(600);
            }
            world.tools = { ...world.tools, phase: 'ready', progress: 1, ready: true, missing: [], items: world.tools.items.map((item) => ({ ...item, found: true })) };
            emit('tools');
            return toolsView();
        },
        startMirror: async () => {
            if (platform !== 'win32') throw new Error('Desktop mirroring only works on Windows. Movies play normally.');
            world.mirror = { ...world.mirror, running: true };
            return { message: 'Capture started' };
        },
        stopMirror: async () => {
            world.mirror = { ...world.mirror, running: false };
            return { message: 'Capture stopped' };
        },
        setMirrorLatency: async (targetSeconds) => {
            const value = Math.max(0.5, Math.min(10, Number(targetSeconds) || 2.5));
            world.mirror = { ...world.mirror, targetSeconds: value };
            return { fixedLatency: { enabled: true, targetSeconds: value } };
        },
        copyText: async (text) => {
            if (typeof text !== 'string' || !text) throw new Error('Nothing to copy.');
            if (typeof copy === 'function') await copy(text);
            return true;
        }
    };

    return {
        services,
        getState,
        getStatus,
        getLibrary: libraryView,
        getTools: toolsView,
        get scenario() { return name; },
        setScenario(next) {
            name = SCENARIOS[next] ? next : 'tour';
            world = buildWorld(name, platform, now());
            emit('library');
            emit('tools');
            emit('status');
        },
        on(event, listener) { listeners[event].add(listener); return () => listeners[event].delete(listener); },
        dispose() { timers.forEach((timer) => clearTimeout(timer)); timers.clear(); }
    };
}
