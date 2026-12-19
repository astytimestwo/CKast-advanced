// What each part of the window says, worked out from the state the main
// process sends. Pure: no DOM, so the tests import it in Node.

import * as format from './format.mjs';

export const FRAME_MS = 1000 / 24;          // one film frame at 24 fps
export const LIP_SYNC_STEP_MS = 10;
export const LIP_SYNC_BIG_STEP_MS = 50;
export const SUBTITLE_STEP_SECONDS = 0.1;
export const SUBTITLE_DELAY_LIMIT = 60;

const EMPTY_TV = { state: 'waiting', everConnected: false, movie: null, laptop: null, tvApp: { features: [], sendsSubtitleTracks: false } };

function tvOf(status) {
    return (status && status.tv) || EMPTY_TV;
}

function serviceOf(status) {
    return (status && status.service) || { state: 'starting', port: 8080 };
}

export function primaryAddress(status) {
    const addresses = (status && status.network && status.network.addresses) || [];
    const primary = addresses.find((entry) => entry.primary) || addresses[0];
    return primary ? primary.address : '';
}

// ---------------------------------------------------------------- service

export function service(status) {
    const current = serviceOf(status);
    const port = current.port || 8080;
    if (current.state === 'port-busy') {
        if (current.busyBy === 'ckast') {
            return {
                blocked: true,
                kind: 'terminal',
                title: 'CKast is already running in a terminal',
                body: `Another CKast, usually ./start-advanced.sh, is using port ${port}. The TV only looks on that port, so this window can’t start its own. Press Ctrl+C in that terminal, then try again.`,
                port
            };
        }
        return {
            blocked: true,
            kind: 'other',
            title: `Another program is using port ${port}`,
            body: `The TV only looks for CKast on port ${port}. Close the program that is using it, then try again.`,
            port
        };
    }
    if (current.state === 'failed') {
        return {
            blocked: true,
            kind: 'failed',
            title: 'CKast couldn’t start its TV service',
            body: current.error || 'Something stopped the service from starting.',
            port
        };
    }
    return { blocked: false, kind: current.state, port };
}

// ---------------------------------------------------------------- the TV link

export function connection(status) {
    const current = serviceOf(status);
    if (current.state === 'port-busy' || current.state === 'failed') {
        return { key: 'offline', title: 'Service stopped', detail: current.state === 'port-busy' ? `Port ${current.port || 8080} is in use` : 'CKast couldn’t start', tone: 'bad' };
    }
    if (current.state === 'starting') return { key: 'starting', title: 'Starting', detail: 'Opening port ' + (current.port || 8080), tone: 'muted' };
    const tv = tvOf(status);
    if (tv.state === 'connected') {
        return { key: 'connected', title: 'TV connected', detail: tv.remoteAddress ? 'TV at ' + tv.remoteAddress : 'Listening on port ' + (current.port || 8080), tone: 'good' };
    }
    if (tv.state === 'reconnecting') {
        return { key: 'reconnecting', title: 'Reconnecting', detail: 'The TV dropped off Wi-Fi', tone: 'warn' };
    }
    return {
        key: 'waiting',
        title: 'Waiting for the TV',
        detail: tv.everConnected ? 'Open CKast on the TV' : 'The TV finds this laptop by itself',
        tone: 'muted'
    };
}

// ---------------------------------------------------------------- now playing

export function moviePosition(movie, now = Date.now(), duration = 0) {
    if (!movie) return 0;
    let position = Number(movie.position) || 0;
    if (movie.state === 'playing' && !movie.seeking && !movie.buffering && Number.isFinite(movie.positionAt)) {
        position += Math.max(0, now - movie.positionAt) / 1000;
    }
    return duration > 0 ? Math.min(position, duration) : position;
}

const SMALL_NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five'];

function countWord(count) {
    return SMALL_NUMBERS[count] || String(count);
}

function relativeTo(root, file) {
    const text = String(file || '');
    const base = String(root || '').replace(/[\\/]+$/, '');
    if (base && text.toLowerCase().startsWith(base.toLowerCase()) && /[\\/]/.test(text.charAt(base.length))) return text.slice(base.length + 1);
    return text;
}

export function laptopMatch(status) {
    const tv = tvOf(status);
    if (!tv.movie) return null;
    const laptop = tv.laptop || { state: 'pending' };
    const player = (status && status.player) || {};
    const name = tv.movie.name;
    if (laptop.state === 'found' || (player.loaded && format.sameFileName(player.fileName, name))) {
        return { state: 'found', title: 'Laptop copy found', detail: player.fileName || name };
    }
    if (laptop.state === 'missing') {
        const explanation = laptop.explanation || {};
        if (explanation.reason === 'ambiguous') {
            const count = explanation.candidates.length;
            const word = countWord(count);
            return {
                state: 'ambiguous',
                title: `${word.charAt(0).toUpperCase() + word.slice(1)} laptop copies, so no sound yet`,
                detail: `${word.charAt(0).toUpperCase() + word.slice(1)} files in your movie folder could be ${name}. CKast won’t guess. Keep one, and the sound starts by itself.`,
                candidates: explanation.candidates.map((file) => relativeTo(status.mediaRoot, file))
            };
        }
        return {
            state: 'missing',
            title: 'No matching laptop file',
            detail: `The TV is playing ${name}. For sound on this laptop, put a copy with exactly that file name in your movie folder. The sound starts by itself as soon as it is there.`,
            candidates: []
        };
    }
    if (laptop.state === 'failed') {
        return { state: 'failed', title: 'The laptop couldn’t start the sound', detail: laptop.error || 'MPV reported an error.' };
    }
    return { state: 'pending', title: 'Looking for the laptop copy', detail: name };
}

export function nowPlaying(status, now = Date.now()) {
    const tv = tvOf(status);
    const blocked = service(status).blocked;
    if (blocked) return { phase: 'offline' };
    if (tv.state === 'waiting') return { phase: 'waiting', everConnected: tv.everConnected };
    if (!tv.movie) {
        if (tv.state === 'connected') return { phase: 'idle' };
        if (tv.state === 'reconnecting') return { phase: 'reconnecting' };
        return { phase: 'waiting', everConnected: tv.everConnected };
    }
    const movie = tv.movie;
    const libraryMovie = status.libraryMovie || null;
    const player = status.player || {};
    const pretty = format.prettyTitle(libraryMovie ? libraryMovie.fileName || libraryMovie.title : movie.name);
    const match = laptopMatch(status);
    const duration = (player.loaded && player.duration) || (libraryMovie && libraryMovie.duration) || 0;
    const position = moviePosition(movie, now, duration);
    let state = movie.state;
    if (movie.seeking) state = 'seeking';
    else if (movie.buffering) state = 'buffering';
    const stateLabels = { playing: 'Playing', paused: 'Paused', seeking: 'Seeking', buffering: 'Buffering' };
    return {
        phase: tv.state === 'reconnecting' ? 'reconnecting' : 'movie',
        title: pretty.title,
        year: pretty.year,
        fileName: movie.name,
        artwork: libraryMovie ? libraryMovie.artwork : null,
        state,
        stateLabel: stateLabels[state] || 'Paused',
        position,
        duration,
        progress: duration > 0 ? Math.min(1, position / duration) : null,
        match,
        // The film in the strip runs while the TV picture runs, with or without laptop sound.
        running: tv.state === 'connected' && state === 'playing'
    };
}

// ---------------------------------------------------------------- lip sync

export function lipSync(audioDelaySeconds) {
    const ms = Math.round((Number(audioDelaySeconds) || 0) * 1000);
    const frames = Math.abs(ms) / FRAME_MS;
    let framesLabel = '';
    if (ms !== 0) {
        if (frames < 0.75) framesLabel = 'less than a frame';
        else if (frames < 1.5) framesLabel = 'about one frame';
        else framesLabel = 'about ' + Math.round(frames) + ' frames';
    }
    return {
        ms,
        value: format.signedMs(ms),
        direction: ms > 0 ? 'later' : ms < 0 ? 'earlier' : 'zero',
        label: ms > 0 ? `Sound plays ${ms} ms later` : ms < 0 ? `Sound plays ${-ms} ms earlier` : 'Picture and sound together',
        framesLabel,
        offsetFrames: ms / FRAME_MS
    };
}

// Lip sync is undone step by step; every value set during this movie is kept.
export function pushLipSyncHistory(history, fromMs, toMs, limit = 20) {
    if (fromMs === toMs) return history;
    const next = history.concat([fromMs]);
    return next.length > limit ? next.slice(next.length - limit) : next;
}

// ---------------------------------------------------------------- subtitles

const TRACK_STATES = {
    queued: { stateLabel: 'Waiting', stage: 'laptop' },
    sending: { stateLabel: 'Sending', stage: 'wire' },
    waiting: { stateLabel: 'TV not ready, trying again', stage: 'wire' },
    loaded: { stateLabel: 'On the TV', stage: 'tv' },
    failed: { stateLabel: 'Didn’t load', stage: 'failed' }
};

export function trackState(state) {
    return TRACK_STATES[state] || { stateLabel: state || 'Waiting', stage: 'laptop' };
}

export function suggestedSubtitleName(fileName) {
    const pretty = format.prettyTitle(fileName);
    return pretty.title.replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.+|\.+$/g, '') + (pretty.year ? '.' + pretty.year : '') + '.en.srt';
}

export function subtitles(status, manual = null, toolsStatus = null) {
    const tv = tvOf(status);
    const subs = (status && status.subtitles) || {};
    const auto = subs.autoSubtitles || { state: 'idle', tracks: [] };
    const delaySeconds = Number(subs.delaySeconds) || 0;
    const base = {
        canSend: !!subs.available,
        delay: { seconds: delaySeconds, label: format.signedSeconds(delaySeconds), available: !!subs.available }
    };
    if (tv.movie && tv.state === 'reconnecting') {
        return { ...base, mode: 'idle', tracks: [], message: 'Subtitles go back to the TV when it reconnects.' };
    }
    if (!tv.movie || tv.state !== 'connected') {
        return { ...base, mode: 'idle', tracks: [], message: 'Subtitles show up here when the TV opens a movie.' };
    }
    const tracks = (auto.tracks || []).map((track) => ({
        key: track.key,
        label: track.label,
        lang: track.lang,
        state: track.state,
        ...trackState(track.state),
        error: track.error || null,
        cueCount: Number.isFinite(track.cueCount) ? track.cueCount : null
    }));
    if (manual && manual.mediaId === tv.movie.mediaId) {
        tracks.push({
            key: 'manual', label: 'PC: ' + manual.name, lang: '', state: 'loaded', ...trackState('loaded'),
            error: null, cueCount: manual.cueCount, manual: true
        });
    }
    const match = laptopMatch(status);
    const findings = subs.laptopFindings || null;
    const automatic = tracks.filter((track) => !track.manual);
    const suggestion = suggestedSubtitleName(tv.movie.name);
    const result = (mode, message, extra = {}) => ({ ...base, mode, tracks, message, suggestion, ...extra });
    if (automatic.length && auto.state !== 'collecting') return result('tracks', '');
    if (!tv.tvApp || !tv.tvApp.sendsSubtitleTracks) {
        return result('manual-only', 'This TV app only takes subtitles you send yourself. Update the TV app to get English and Hindi automatically.');
    }
    if (match && (match.state === 'missing' || match.state === 'ambiguous')) {
        return result('no-copy', 'With no laptop copy of this movie there are no subtitles to find. You can still send an SRT.');
    }
    if (auto.state === 'collecting') {
        return result('collecting', 'Looking for English and Hindi subtitles. The first look at a movie can take a minute.');
    }
    if (auto.state === 'failed') {
        return result('failed', 'Couldn’t read this movie’s subtitles. ' + (auto.error || ''));
    }
    if (auto.state === 'none' && toolsStatus && tools(toolsStatus).subtitlesLimited) {
        return result('needs-ffmpeg', 'CKast needs FFmpeg to read the subtitles inside this movie. Install it and open the movie on the TV again, or send an SRT now.');
    }
    if (auto.state === 'none') {
        const pictures = findings && Array.isArray(findings.pictureStreams) ? findings.pictureStreams : [];
        if (pictures.length) {
            const kinds = [...new Set(pictures.map((stream) => (/pgs/.test(stream.codec) ? 'PGS' : /dvd/.test(stream.codec) ? 'DVD' : 'DVB')))];
            return result('picture-only',
                `This movie’s subtitles are pictures (${kinds.join(', ')}), so CKast can’t send them. Save an English .srt next to the movie as ${suggestion} and open the movie on the TV again, or send one now.`,
                { pictureLanguages: [...new Set(pictures.map((stream) => format.language(stream.lang)).filter(Boolean))], pictureKinds: kinds });
        }
        return result('none', `No English or Hindi subtitles for this movie. Save an English .srt next to it as ${suggestion}, or send one now.`);
    }
    return result('collecting', 'Getting subtitles ready for the TV.');
}

export function nextSubtitleDelay(current, step) {
    const value = Math.round(((Number(current) || 0) + step) * 10) / 10;
    return Math.max(-SUBTITLE_DELAY_LIMIT, Math.min(SUBTITLE_DELAY_LIMIT, value));
}

export function parseSubtitleDelay(text) {
    const value = Number(String(text || '').trim().replace(',', '.').replace('−', '-').replace(/\s*s$/i, ''));
    if (!Number.isFinite(value) || Math.abs(value) > SUBTITLE_DELAY_LIMIT) return null;
    return Math.round(value * 10) / 10;
}

// ---------------------------------------------------------------- laptop sound

export function audioTrackLabel(track) {
    const parts = [];
    const lang = format.language(track.language);
    parts.push(lang || 'Track ' + track.id);
    const title = String(track.title || '').trim();
    if (title && title.toLowerCase() !== lang.toLowerCase()) parts.push(title);
    const layout = format.channels(track.channels);
    if (layout) parts.push(layout);
    if (track.codec) parts.push(format.codec(track.codec));
    return parts.join(' · ');
}

export function sound(status) {
    const player = (status && status.player) || {};
    const movie = tvOf(status).movie;
    let label = 'Not playing';
    let state = 'idle';
    if (player.loaded) {
        if (!player.paused) { label = 'Playing on this laptop'; state = 'playing'; }
        else if (movie && movie.buffering) { label = 'Waiting while the TV buffers'; state = 'waiting'; }
        else if (movie && movie.seeking) { label = 'Following the TV to the new spot'; state = 'waiting'; }
        else { label = 'Paused with the TV'; state = 'paused'; }
    }
    const volume = Math.max(0, Math.min(100, Math.round(Number(player.volume) || 0)));
    return {
        state,
        label,
        volume,
        muted: !!player.muted,
        volumeLabel: player.muted ? 'Muted on the TV remote' : 'Volume ' + volume,
        tracks: (player.audioTracks || []).map((track) => ({ id: track.id, label: audioTrackLabel(track), selected: track.id === player.selectedAudioTrackId })),
        selectedId: player.selectedAudioTrackId,
        canStop: !!player.loaded
    };
}

// ---------------------------------------------------------------- the film strip

export function gate(status, now = Date.now()) {
    const playing = nowPlaying(status, now);
    const sync = lipSync(status && status.player ? status.player.audioDelay : 0);
    if (playing.phase === 'offline') return { mode: 'off', running: false, sound: 'none', offsetFrames: 0, artwork: null, seed: '' };
    if (playing.phase !== 'movie' && playing.phase !== 'reconnecting') {
        return { mode: 'leader', running: false, sound: 'none', offsetFrames: 0, artwork: null, seed: '', lamp: playing.phase === 'idle' };
    }
    if (playing.phase === 'reconnecting') {
        return { mode: 'film', running: false, sound: 'waiting', offsetFrames: sync.offsetFrames, artwork: playing.artwork, seed: playing.fileName, lamp: false };
    }
    const matchState = playing.match ? playing.match.state : 'pending';
    let sound = 'silent';
    if (matchState === 'found') sound = playing.state === 'playing' ? 'locked' : 'waiting';
    else if (matchState === 'pending') sound = 'waiting';
    return {
        mode: 'film',
        running: playing.running,
        sound,
        offsetFrames: matchState === 'found' ? sync.offsetFrames : 0,
        artwork: playing.artwork,
        seed: playing.fileName,
        lamp: true
    };
}

// ---------------------------------------------------------------- library

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function movieMeta(item) {
    return [format.runtime(item.duration), item.picture, format.mbps(item.mbps)].filter(Boolean).join(' · ');
}

export function libraryCard(item) {
    const pretty = format.prettyTitle(item.fileName || item.title);
    return {
        id: item.id,
        title: pretty.title,
        year: pretty.year,
        fileName: item.fileName,
        folder: item.folder,
        meta: movieMeta(item),
        overLimit: !!item.overLimit,
        mbps: item.mbps,
        artwork: item.artwork || null,
        searchText: (pretty.title + ' ' + pretty.year + ' ' + (item.relativePath || '')).toLowerCase()
    };
}

export function libraryCards(library, { query = '', filter = 'all' } = {}) {
    const all = ((library && library.items) || []).map(libraryCard)
        .sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.year, b.year));
    const needle = String(query || '').trim().toLowerCase();
    const visible = all.filter((card) => {
        if (filter === 'stream' && card.overLimit) return false;
        if (filter === 'usb' && !card.overLimit) return false;
        return !needle || needle.split(/\s+/).every((word) => card.searchText.includes(word));
    });
    return {
        cards: visible,
        counts: {
            all: all.length,
            stream: all.filter((card) => !card.overLimit).length,
            usb: all.filter((card) => card.overLimit).length
        }
    };
}

export function howToWatch(item, maxMbps = 25) {
    const where = item.relativePath ? item.relativePath.replace(/\\/g, '/') : item.fileName;
    if (item.overLimit) {
        return {
            route: 'usb',
            title: 'Play this one from USB',
            text: `At ${format.mbps(item.mbps)} it is too heavy for Wi-Fi: CKast streams movies up to ${maxMbps} Mbps. Copy it to a USB drive and open it from the TV’s USB source. The laptop still plays the sound from this copy.`
        };
    }
    return {
        route: 'laptop',
        title: 'Stream it from this laptop',
        text: `On the TV, open CKast, choose Laptop and pick ${where}. The laptop plays the sound.`
    };
}

export function movieSubtitles(item) {
    const subs = item.subtitles || { text: [], picture: [], external: [] };
    const languages = [...new Set(subs.text.map((track) => track.language).filter(Boolean))];
    const lines = [];
    if (languages.length) lines.push('In the file: ' + languages.join(', '));
    if (subs.external.length) lines.push(format.plural(subs.external.length, 'subtitle file', 'subtitle files') + ' next to it');
    if (subs.picture.length && !languages.length) {
        lines.push('Only picture-based subtitles (' + [...new Set(subs.picture.map((track) => (/pgs/i.test(track.codec) ? 'PGS' : 'DVD')))].join(', ') + ')');
    }
    let note = '';
    if (subs.pictureOnly) note = 'Picture-based subtitles can’t be sent to the TV. Save an English .srt next to this movie to have subtitles.';
    else if (!subs.sendable) note = 'No English or Hindi subtitles. An English .srt saved next to the movie goes to the TV by itself.';
    else note = 'English and Hindi go to the TV’s subtitle menu by themselves.';
    return { lines: lines.length ? lines : ['None in the file'], note };
}

// ---------------------------------------------------------------- Wi-Fi check

export function speedTestUrl(status) {
    const address = primaryAddress(status);
    const port = (status && status.network && status.network.port) || 8080;
    return address ? `http://${address}:${port}/speedtest` : '';
}

export function speedTest(status, maxMbps = 25, now = Date.now()) {
    const test = (status && status.speedTest) || {};
    const url = speedTestUrl(status);
    if (test.testing) {
        return {
            phase: 'testing',
            title: 'The TV is testing',
            detail: test.multiConnection ? 'Now with four connections at once' : 'One connection first, the way a movie streams',
            url
        };
    }
    if (test.result && Number.isFinite(test.result.singleMbps)) {
        const single = test.result.singleMbps;
        const multi = test.result.multiMbps;
        let verdict;
        if (single >= maxMbps * 1.4) verdict = { tone: 'good', text: `Comfortable for every movie CKast streams (up to ${maxMbps} Mbps).` };
        else if (single >= maxMbps) verdict = { tone: 'ok', text: `Enough for movies up to ${maxMbps} Mbps, with little to spare. On busy Wi-Fi, heavy scenes may pause.` };
        else verdict = { tone: 'bad', text: `Less than the ${maxMbps} Mbps CKast streams. Movies near that may pause; play them from USB.` };
        return {
            phase: 'result',
            mbps: single,
            value: format.mbps(single),
            headline: `Your TV can stream about ${format.mbps(single)}`,
            multiLabel: Number.isFinite(multi) ? `With four connections at once: ${format.mbps(multi)}` : '',
            verdict,
            testedAt: test.result.at,
            testedLabel: 'Tested ' + format.ago(test.result.at, now) + (test.result.from ? ' from ' + test.result.from : ''),
            gauge: { value: single, limit: maxMbps, max: Math.max(100, Math.ceil(Math.max(single, multi || 0) / 50) * 50) },
            url
        };
    }
    return { phase: 'idle', url };
}

// ---------------------------------------------------------------- tools

export function tools(toolsStatus) {
    const status = toolsStatus || { items: [], ready: false, install: {} };
    const has = (id) => (status.items || []).some((item) => item.id === id && item.found);
    const missing = (status.items || []).filter((item) => !item.found);
    return {
        ready: !!status.ready,
        managed: !!status.managed,
        missingLabels: missing.map((item) => item.label),
        soundBlocked: !has('mpv'),
        libraryBlocked: !has('ffprobe'),
        subtitlesLimited: !has('ffmpeg'),
        command: (status.install && status.install.command) || '',
        note: (status.install && status.install.note) || '',
        rows: (status.items || []).map((item) => ({
            id: item.id, label: item.label, purpose: item.purpose, found: !!item.found,
            detail: item.found ? item.path : 'Not found' + (item.source && item.source !== 'PATH' && item.source !== 'CKast' ? ' at ' + item.source : ''),
            state: item.found ? 'Found' : 'Missing'
        })),
        working: ['preparing', 'downloading', 'verifying', 'installing'].includes(status.phase),
        progress: Number(status.progress) || 0,
        error: status.error || null
    };
}

// What the missing tools do, in one sentence, for the banner.
export function missingToolsSentence(view) {
    const parts = [];
    if (view.soundBlocked) parts.push('MPV plays the movie’s sound');
    const readers = view.missingLabels.filter((label) => label !== 'MPV');
    if (readers.length) parts.push(joinList(readers) + (readers.length === 1 ? ' reads' : ' read') + ' movies and subtitles');
    const count = view.missingLabels.length;
    return parts.join('; ') + '. Install ' + (count === 1 ? 'it' : 'them') + ' once' + (view.soundBlocked ? ', then press play on the TV.' : ', then check again.');
}

export function joinList(items) {
    if (items.length <= 1) return items.join('');
    return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}
