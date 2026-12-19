'use strict';
// Finds the English and Hindi subtitles for the movie the TV is playing:
// text tracks embedded in the file (extracted once with ffmpeg and cached)
// plus SRT/ASS/VTT files the user downloaded next to it or into a library
// folder named after the movie. Everything else is ignored on purpose; the
// user's files often carry ~40 languages and they only want these two.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;
const TEXT_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);
// Subtitles stored as pictures (Blu-ray PGS, DVD/DVB bitmaps). They cannot be
// turned into text, so they are only reported, never sent.
const PICTURE_CODECS = new Set(['hdmv_pgs_subtitle', 'pgssub', 'dvd_subtitle', 'dvdsub', 'dvb_subtitle', 'dvbsub', 'xsub']);
const MAX_FINDINGS = 64;
const SIDECAR_EXTENSIONS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const MAX_SIDECARS = 6;
const MAX_WALK_DEPTH = 4;
const CACHE_KEEP = 40;
const CACHE_VERSION = 1;

const LANGUAGE_TOKENS = new Map([
    ['eng', 'eng'], ['english', 'eng'], ['en', 'eng'],
    ['hin', 'hin'], ['hindi', 'hin'], ['hi', 'hin']
]);
// Explicit tokens for other languages: a sidecar carrying one is skipped.
// Two-letter codes that are also common English words (no, it, he, …) are
// left out so a release tag cannot hide an English file.
const OTHER_LANGUAGE_TOKENS = new Set((
    'ara arabic bul bulgarian chi zho chinese chs cht cze ces czech dan danish dut nld dutch ' +
    'est estonian fin finnish fre fra french ger deu german gre ell greek heb hebrew hun hungarian ' +
    'ind indonesian ita italian jpn japanese kor korean lav latvian lit lithuanian may msa malay ' +
    'nor norwegian pol polish por portuguese brazilian ptbr rum ron romanian rus russian ' +
    'slo slk slovak slv slovenian slovene spa spanish latino swe swedish tha thai tur turkish ' +
    'ukr ukrainian vie vietnamese per fas persian farsi urd urdu ben bengali tam tamil tel telugu ' +
    'mal malayalam kan kannada mar marathi guj gujarati pan punjabi hrv croatian srp serbian ' +
    'cat catalan baq eus basque glg galician ice isl icelandic fil tagalog ' +
    'fr de es pt ru ja zh ko ar nl sv da fi pl tr cs el hu ro vi th ta te ml kn bn mr ur fa sr hr sk sl bg lt lv et'
).split(/\s+/));
const RELEASE_TOKENS = new Set((
    'bluray bdrip brrip bdremux remux webrip webdl web dl hdrip dvdrip dvd hdtv uhd hdr hdr10 dv dovi ' +
    'x264 x265 h264 h265 hevc avc xvid 10bit 8bit 4k imax extended unrated proper repack remastered ' +
    'aac ac3 dts ddp5 atmos truehd'
).split(/\s+/));

function tokens(text) {
    return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
// The movie's identity for sidecar matching: title tokens up to the year
// (or the first release tag such as 1080p/BluRay), plus that year if any.
function movieIdentity(fileName) {
    const words = tokens(path.parse(fileName).name);
    const title = [];
    let year = null;
    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (i > 0 && /^(19|20)\d\d$/.test(word)) { year = word; break; }
        if (i > 0 && (RELEASE_TOKENS.has(word) || /^\d{3,4}p$/.test(word))) break;
        title.push(word);
    }
    return { title, year };
}
function matchesMovie(name, identity) {
    if (!identity.title.length) return false;
    const have = new Set(tokens(name));
    return identity.title.every(word => have.has(word)) && (!identity.year || have.has(identity.year));
}
// 'eng' | 'hin' | 'other' | null (no language token at all).
function languageFromTokens(words, ignore = new Set()) {
    let found = null;
    for (const word of words) {
        if (ignore.has(word)) continue;
        const lang = LANGUAGE_TOKENS.get(word);
        if (lang) { if (!found) found = lang; continue; }
        if (OTHER_LANGUAGE_TOKENS.has(word)) return 'other';
    }
    return found;
}
// Untagged files: Devanagari → Hindi, Latin → English, any other script → skip.
function languageFromText(text) {
    let devanagari = 0, latin = 0, other = 0;
    const sample = text.length > 200000 ? text.slice(0, 200000) : text;
    for (const line of sample.split(/\r?\n/)) {
        if (!line || line.includes('-->') || /^\d+$/.test(line.trim())) continue;
        for (const ch of line.replace(/<[^>]*>|\{[^}]*\}/g, '')) {
            if (/[ऀ-ॿ]/.test(ch)) devanagari++;
            else if (/[A-Za-zÀ-ɏ]/.test(ch)) latin++;
            else if (/\p{L}/u.test(ch)) other++;
        }
    }
    const letters = devanagari + latin + other;
    if (!letters) return null;
    if (devanagari / letters >= 0.3) return 'hin';
    if (latin / letters >= 0.5) return 'eng';
    return null;
}
function decodeSubtitle(bytes, { legacyFallback = false } = {}) {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_SUBTITLE_BYTES) return null;
    let encoding = 'utf-8';
    if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
    if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch (_) {
        // Downloaded English SRTs are often Windows-1252; never guess for UTF-16.
        if (!legacyFallback || encoding !== 'utf-8') return null;
        try { return new TextDecoder('windows-1252').decode(bytes); } catch (_) { return null; }
    }
}
function isSrt(text) { return typeof text === 'string' && /-->/.test(text) && !!text.trim(); }

function normalizeStreamLanguage(stream) {
    const tags = stream.tags || {};
    const raw = String(tags.language || '').toLowerCase().split(/[-_]/)[0];
    const title = String(tags.title || '');
    if (raw === 'eng' || raw === 'en') return 'eng';
    if (raw === 'hin' || raw === 'hi') return 'hin';
    if (!raw || raw === 'und') {
        if (/english/i.test(title)) return 'eng';
        if (/hindi|हिन्दी|हिंदी/i.test(title)) return 'hin';
    }
    return null;
}
function streamKind(stream) {
    const title = String((stream.tags && stream.tags.title) || '');
    const disposition = stream.disposition || {};
    if (disposition.forced || /forced|foreign parts|signs/i.test(title)) return 'forced';
    if (disposition.hearing_impaired || /\bsdh\b|\bcc\b|hearing|closed.?caption/i.test(title)) return 'sdh';
    return 'regular';
}
const LANGUAGE_NAMES = { eng: 'English', hin: 'Hindi' };
// Lower rank shows first. Sidecars slot in after the regular embedded track
// of their language: the embedded one is timed to this exact file.
const RANK = { 'eng:regular': 0, 'eng:sdh': 1, 'eng:side': 2, 'eng:forced': 3, 'hin:regular': 4, 'hin:side': 5, 'hin:sdh': 6, 'hin:forced': 6 };

// Pure: ffprobe JSON → the picture-based subtitle streams, with their language.
function pictureSubtitleStreams(probe) {
    const streams = (probe && Array.isArray(probe.streams)) ? probe.streams : [];
    return streams
        .filter(stream => (!stream.codec_type || stream.codec_type === 'subtitle') &&
            PICTURE_CODECS.has(String(stream.codec_name || '').toLowerCase()))
        .map(stream => ({
            index: stream.index,
            codec: String(stream.codec_name || '').toLowerCase(),
            lang: normalizeStreamLanguage(stream) || String((stream.tags && stream.tags.language) || '').toLowerCase() || null
        }));
}

// Pure: ffprobe JSON → ordered, labelled embedded tracks to extract.
function selectEmbeddedTracks(probe) {
    const streams = (probe && Array.isArray(probe.streams)) ? probe.streams : [];
    const picked = [];
    for (const stream of streams) {
        if (stream.codec_type && stream.codec_type !== 'subtitle') continue;
        if (!TEXT_CODECS.has(String(stream.codec_name || '').toLowerCase())) continue;
        if (!Number.isInteger(stream.index)) continue;
        const lang = normalizeStreamLanguage(stream);
        if (!lang) continue;
        const kind = streamKind(stream);
        const base = LANGUAGE_NAMES[lang] + (kind === 'sdh' ? ' SDH' : kind === 'forced' ? ' (forced)' : '');
        picked.push({ streamIndex: stream.index, lang, kind, rank: RANK[lang + ':' + kind], base, title: String((stream.tags && stream.tags.title) || '').trim() });
    }
    picked.sort((a, b) => a.rank - b.rank || a.streamIndex - b.streamIndex);
    const counts = new Map();
    picked.forEach(track => counts.set(track.base, (counts.get(track.base) || 0) + 1));
    const seen = new Map();
    for (const track of picked) {
        const n = (seen.get(track.base) || 0) + 1;
        seen.set(track.base, n);
        track.label = track.base;
        if (counts.get(track.base) > 1) {
            // Name duplicates by what their title adds ("British", "Commentary"), else a number.
            const extra = track.title
                .replace(/english|hindi|\bsdh\b|\bcc\b|forced|\bfull\b|\bsubtitles?\b|\bsubs?\b/gi, ' ')
                .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
            track.label = track.base + ' · ' + (extra && extra.length <= 24 ? extra : String(n));
        }
    }
    return picked;
}

function defaultRun(command, args, { maxBytes = 64 * 1024 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
        let child;
        try { child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); }
        catch (err) { reject(err); return; }
        const out = [], err = [];
        let outBytes = 0, errBytes = 0;
        child.stdout.on('data', chunk => { outBytes += chunk.length; if (outBytes <= maxBytes) out.push(chunk); });
        child.stderr.on('data', chunk => { errBytes += chunk.length; if (errBytes <= 65536) err.push(chunk); });
        child.on('error', reject);
        child.on('close', code => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8'), truncated: outBytes > maxBytes }));
    });
}

function shortName(fileName, max = 36) {
    const stem = path.parse(fileName).name;
    return stem.length <= max ? stem : stem.slice(0, max - 1) + '…';
}

function createLaptopSubtitles({
    findLocalMatchingFile, mediaRoots = [], cacheDir, ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe',
    log = () => {}, reportError = () => {}, run = defaultRun
} = {}) {
    if (typeof findLocalMatchingFile !== 'function') throw new TypeError('findLocalMatchingFile is required');
    if (!cacheDir) throw new TypeError('cacheDir is required');
    const extracting = new Map();
    // What the last look at each TV movie found, for the desktop app.
    const findings = new Map();
    function noteFindings(fileName, entry) {
        const key = path.basename(String(fileName).replace(/\\/g, '/')).toLowerCase();
        findings.delete(key);
        findings.set(key, entry);
        if (findings.size > MAX_FINDINGS) findings.delete(findings.keys().next().value);
    }

    async function probe(moviePath) {
        const result = await run(ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_streams', '-select_streams', 's', moviePath], { maxBytes: 8 * 1024 * 1024 });
        if (result.code !== 0) throw new Error('ffprobe failed: ' + result.stderr.trim().slice(0, 300));
        return JSON.parse(result.stdout.toString('utf8') || '{}');
    }

    async function readCached(dir, selected) {
        let manifest;
        try { manifest = JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8')); } catch (_) { return null; }
        if (!manifest || manifest.version !== CACHE_VERSION || !Array.isArray(manifest.streams)) return null;
        if (!selected.every(track => manifest.streams.includes(track.streamIndex))) return null;
        const now = new Date();
        fsp.utimes(dir, now, now).catch(() => {});
        return loadExtracted(dir, selected);
    }
    async function loadExtracted(dir, selected) {
        const tracks = [];
        for (const track of selected) {
            let bytes;
            try { bytes = await fsp.readFile(path.join(dir, track.streamIndex + '.srt')); } catch (_) { continue; }
            const text = decodeSubtitle(bytes);
            if (!isSrt(text)) continue; // empty or oversized track
            tracks.push({ ...track, text });
        }
        return tracks;
    }
    async function pruneCache(keepDir) {
        let entries;
        try { entries = await fsp.readdir(cacheDir, { withFileTypes: true }); } catch (_) { return; }
        const dirs = [];
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const full = path.join(cacheDir, entry.name);
            if (full === keepDir) continue;
            try { dirs.push({ full, mtime: (await fsp.stat(full)).mtimeMs }); } catch (_) {}
        }
        dirs.sort((a, b) => b.mtime - a.mtime);
        for (const old of dirs.slice(CACHE_KEEP - 1)) await fsp.rm(old.full, { recursive: true, force: true }).catch(() => {});
    }
    async function extract(moviePath, dir, selected) {
        const cached = await readCached(dir, selected);
        if (cached) return cached;
        await fsp.mkdir(dir, { recursive: true });
        const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', moviePath];
        for (const track of selected) args.push('-map', '0:' + track.streamIndex, '-c:s', 'srt', '-f', 'srt', path.join(dir, track.streamIndex + '.srt.part'));
        const started = Date.now();
        const result = await run(ffmpegPath, args, { maxBytes: 1024 * 1024 });
        if (result.code !== 0) throw new Error('ffmpeg subtitle extraction failed: ' + result.stderr.trim().slice(0, 300));
        for (const track of selected) {
            const part = path.join(dir, track.streamIndex + '.srt.part');
            await fsp.rename(part, path.join(dir, track.streamIndex + '.srt')).catch(() => {});
        }
        await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ version: CACHE_VERSION, movie: moviePath, streams: selected.map(track => track.streamIndex) }));
        log('[Subtitles] Extracted ' + selected.length + ' track(s) from ' + path.basename(moviePath) + ' in ' + (Date.now() - started) + ' ms');
        pruneCache(dir).catch(() => {});
        return loadExtracted(dir, selected);
    }

    async function embeddedTracks(moviePath, info, note) {
        const probed = await probe(moviePath);
        if (note) note.pictureStreams = pictureSubtitleStreams(probed);
        const selected = selectEmbeddedTracks(probed);
        if (!selected.length) return [];
        const hash = crypto.createHash('sha1').update(path.resolve(moviePath) + '|' + info.size + '|' + info.mtimeMs).digest('hex');
        const dir = path.join(cacheDir, hash);
        // One extraction per file, even if the TV reconnects mid-way.
        let job = extracting.get(dir);
        if (!job) {
            job = extract(moviePath, dir, selected).finally(() => extracting.delete(dir));
            extracting.set(dir, job);
        }
        const stem = path.parse(moviePath).name;
        return (await job).map(track => ({
            key: 'emb:' + track.streamIndex, lang: track.lang, label: track.label,
            name: stem + '.' + track.streamIndex + '.' + track.lang + '.srt', text: track.text, rank: track.rank
        }));
    }

    function rootFor(file) {
        const resolved = path.resolve(file);
        for (const root of mediaRoots) {
            const base = path.resolve(root);
            const rel = path.relative(base, resolved);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return { root: base, rel };
        }
        return null;
    }
    // Subtitle files whose own name, or whose folder name, matches the movie.
    function findSidecarFiles(moviePath) {
        const identity = movieIdentity(path.basename(moviePath));
        const found = new Map();
        const roots = mediaRoots.map(root => path.resolve(root));
        const movieDir = path.dirname(path.resolve(moviePath));
        function consider(file, folderMatches) {
            if (!SIDECAR_EXTENSIONS.has(path.extname(file).toLowerCase())) return;
            if (folderMatches || matchesMovie(path.basename(file), identity)) found.set(path.resolve(file), folderMatches);
        }
        function visit(dir, depth, folderMatches) {
            let entries;
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
            for (const entry of entries) {
                if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (depth < MAX_WALK_DEPTH) visit(full, depth + 1, folderMatches || matchesMovie(entry.name, identity));
                } else if (entry.isFile()) consider(full, folderMatches);
            }
        }
        roots.forEach(root => visit(root, 0, false));
        if (!rootFor(moviePath)) visit(movieDir, MAX_WALK_DEPTH, false);
        return [...found.entries()].map(([file, folderMatches]) => ({ file, folderMatches }));
    }
    async function readSidecar(candidate, identity) {
        const { file } = candidate;
        const info = await fsp.stat(file);
        if (!info.isFile() || info.size > MAX_SUBTITLE_BYTES || !info.size) return null;
        const titleWords = new Set(identity.title);
        let lang = languageFromTokens(tokens(path.parse(file).name), titleWords);
        if (!lang && candidate.folderMatches) lang = languageFromTokens(tokens(path.basename(path.dirname(file))), titleWords);
        if (lang === 'other') return null;
        const ext = path.extname(file).toLowerCase();
        let text;
        if (ext === '.srt') text = decodeSubtitle(await fsp.readFile(file), { legacyFallback: true });
        else {
            const result = await run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-f', 'srt', 'pipe:1'], { maxBytes: MAX_SUBTITLE_BYTES });
            if (result.code === 0 && !result.truncated) text = decodeSubtitle(result.stdout);
        }
        if (!isSrt(text)) return null;
        if (!lang) lang = languageFromText(text);
        if (lang !== 'eng' && lang !== 'hin') return null;
        const where = rootFor(file);
        const rel = (where ? where.rel : file).split(path.sep).join('/');
        const name = path.basename(file, ext) + '.srt';
        return { key: 'side:' + rel, lang, label: LANGUAGE_NAMES[lang] + ' · ' + shortName(file), name, text, rank: RANK[lang + ':side'] };
    }
    async function sidecarTracks(moviePath) {
        const identity = movieIdentity(path.basename(moviePath));
        const tracks = [];
        const candidates = findSidecarFiles(moviePath).sort((a, b) => a.file.localeCompare(b.file));
        for (const candidate of candidates) {
            if (tracks.length >= MAX_SIDECARS) break;
            try {
                const track = await readSidecar(candidate, identity);
                if (track) tracks.push(track);
            } catch (err) { reportError('subtitle_sidecar_failed', err); }
        }
        return tracks;
    }

    async function collect(fileName) {
        const started = Date.now();
        const moviePath = findLocalMatchingFile(fileName);
        if (!moviePath) { log('[Subtitles] No laptop copy of ' + fileName + '; no PC subtitles.'); return []; }
        const info = await fsp.stat(moviePath);
        const note = { moviePath, pictureStreams: [], textTracks: 0, sidecars: 0 };
        const [embedded, sidecars] = await Promise.all([
            embeddedTracks(moviePath, info, note).catch(err => { reportError('subtitle_embedded_failed', err); return []; }),
            sidecarTracks(moviePath).catch(err => { reportError('subtitle_sidecar_failed', err); return []; })
        ]);
        const all = [...embedded, ...sidecars].sort((a, b) => a.rank - b.rank);
        noteFindings(fileName, { ...note, textTracks: embedded.length, sidecars: sidecars.length, at: Date.now() });
        log('[Subtitles] ' + path.basename(moviePath) + ': ' + (all.map(track => track.label).join(', ') || 'no English/Hindi subtitles') + ' (' + (Date.now() - started) + ' ms)');
        return all.map(({ key, lang, label, name, text }) => ({ key, lang, label, name, text }));
    }
    return {
        collect,
        // What collect() found for this TV file name last time, or null.
        findingsFor(fileName) {
            if (typeof fileName !== 'string' || !fileName) return null;
            const entry = findings.get(path.basename(fileName.replace(/\\/g, '/')).toLowerCase());
            return entry ? { ...entry, pictureStreams: entry.pictureStreams.map(stream => ({ ...stream })) } : null;
        }
    };
}

module.exports = {
    createLaptopSubtitles, selectEmbeddedTracks, pictureSubtitleStreams, movieIdentity, matchesMovie,
    languageFromTokens, languageFromText, decodeSubtitle, MAX_SUBTITLE_BYTES
};
