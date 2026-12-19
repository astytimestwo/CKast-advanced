'use strict';

// Serves the laptop's movie library to the TV over Wi-Fi.
//
//   GET /library/list?path=<dir>            -> folders + playable video files
//                                              (files over the bitrate cap are
//                                              listed apart, in overLimit)
//   GET|HEAD /library/file/<seg>/<seg>/...   -> byte stream with Range support
//
// The file route hides the audio from the TV on the fly, so the TV plays the
// picture silently while the laptop plays the sound in MPV: Matroska audio
// elements become same-size EBML Void (see mkvAudioStrip.js), an MP4 sound
// 'trak' becomes 'free'. Content-Length and every byte offset stay the same.

const fs = require('fs');
const path = require('path');
const { Transform, pipeline } = require('stream');
const { pathKey } = require('./pathKey');
const {
    readAt,
    readEbmlElementAt,
    readUnsigned,
    readFloat,
    ebmlChildren
} = require('./ebml');
const { buildStripPlan, createStripTransform } = require('./mkvAudioStrip');

const VIDEO_EXTENSIONS = new Set([
    '.mkv', '.webm', '.mp4', '.m4v', '.mov', '.avi', '.ts', '.m2ts',
    '.wmv', '.mpg', '.mpeg', '.flv'
]);

const CONTENT_TYPES = {
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.ts': 'video/mp2t',
    '.m2ts': 'video/mp2t',
    '.avi': 'video/x-msvideo',
    '.wmv': 'video/x-ms-wmv',
    '.mpg': 'video/mpeg',
    '.mpeg': 'video/mpeg',
    '.flv': 'video/x-flv'
};

// void : Matroska: every audio element (TrackEntry, SimpleBlock/BlockGroup,
//        cue entry) becomes an EBML Void of the same size (mkvAudioStrip.js),
//        so the TV sees a plain video-only file. MP4: sound 'trak' -> 'free'.
// type : Matroska audio TrackType 2 -> 0x20 (control); MP4 same as void.
//        Caused shimmer / missing picture in motion scenes on the Samsung TV
//        (the audio blocks stay in the clusters under an odd track type).
// codec: Matroska audio CodecID -> 'XXXX...'; MP4 unchanged.
// keep : no patch (the TV plays the sound too; mute the TV).
const AUDIO_MODES = new Set(['void', 'type', 'codec', 'keep']);
const DEFAULT_AUDIO_MODE = 'void';
// Files whose average bitrate is above this are left out of the TV's list:
// the Wi-Fi link to the TV can't keep up with them (play those from USB).
const DEFAULT_MAX_MBPS = 25;
const MKV_HIDDEN_TRACK_TYPE = 0x20;
const SKIPPED_NAMES = new Set(['$recycle.bin', 'system volume information']);

const STREAM_HIGH_WATER_MARK = 1024 * 1024;
const MKV_SCAN_LIMIT = 64 * 1024 * 1024;
const MKV_TRACKS_MAX = 16 * 1024 * 1024;
const MP4_MAX_BOXES = 100000;
const LIST_CONCURRENCY = 8;

// Matroska / EBML element IDs (with marker bits, as they appear in the file).
const EBML_HEADER = 0x1A45DFA3;
const SEGMENT = 0x18538067;
const CLUSTER = 0x1F43B675;
const TRACKS = 0x1654AE6B;
const INFO = 0x1549A966;
const TIMESTAMP_SCALE = 0x2AD7B1;
const DURATION = 0x4489;
const SEEK_HEAD = 0x114D9B74;
const SEEK = 0x4DBB;
const SEEK_ID = 0x53AB;
const SEEK_POSITION = 0x53AC;
const CUES = 0x1C53BB6B;
const MKV_SMALL_MASTER_MAX = 1024 * 1024;
const TRACK_ENTRY = 0xAE;
const TRACK_TYPE = 0x83;
const TRACK_NUMBER = 0xD7;
const CODEC_ID = 0x86;
const CRC32 = 0xBF;
const EBML_VOID = 0xEC;

const MP4_TOP_LEVEL_TYPES = new Set([
    'ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'pnot', 'uuid', 'pdin', 'styp', 'sidx', 'moof', 'meta'
]);

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

// ---------------------------------------------------------------- EBML

function parseMatroskaTracks(buf, baseOffset) {
    const tracks = [];
    let tracksCrcOffset = null;
    for (const child of ebmlChildren(buf, 0, buf.length)) {
        if (child.id === CRC32) {
            tracksCrcOffset = baseOffset + child.offset;
            continue;
        }
        if (child.id !== TRACK_ENTRY) continue;
        const track = {
            entryOffset: baseOffset + child.offset,
            number: null,
            type: null,
            typeOffset: null,
            typeLength: 0,
            codecId: null,
            codecIdOffset: null,
            codecIdLength: 0,
            crcOffset: null
        };
        for (const field of ebmlChildren(buf, child.dataStart, child.dataEnd)) {
            const length = field.dataEnd - field.dataStart;
            if (field.id === TRACK_TYPE && length >= 1 && length <= 6) {
                track.type = readUnsigned(buf, field.dataStart, length);
                track.typeOffset = baseOffset + field.dataStart;
                track.typeLength = length;
            } else if (field.id === TRACK_NUMBER && length >= 1 && length <= 6) {
                track.number = readUnsigned(buf, field.dataStart, length);
            } else if (field.id === CODEC_ID) {
                track.codecId = buf.toString('latin1', field.dataStart, field.dataEnd).replace(/\0+$/, '');
                track.codecIdOffset = baseOffset + field.dataStart;
                track.codecIdLength = length;
            } else if (field.id === CRC32) {
                track.crcOffset = baseOffset + field.offset;
            }
        }
        tracks.push(track);
    }
    return { tracks, tracksCrcOffset };
}

function parseMatroskaDuration(buf) {
    let scale = 1000000;
    let duration = null;
    for (const field of ebmlChildren(buf, 0, buf.length)) {
        const length = field.dataEnd - field.dataStart;
        if (field.id === TIMESTAMP_SCALE && length >= 1 && length <= 6) scale = readUnsigned(buf, field.dataStart, length);
        else if (field.id === DURATION) duration = readFloat(buf, field.dataStart, length);
    }
    if (duration === null) return null;
    const seconds = duration * scale / 1e9;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function parseSeekHeadCues(buf, segmentStart) {
    for (const seek of ebmlChildren(buf, 0, buf.length)) {
        if (seek.id !== SEEK) continue;
        let id = null;
        let position = null;
        for (const field of ebmlChildren(buf, seek.dataStart, seek.dataEnd)) {
            const length = field.dataEnd - field.dataStart;
            if (length < 1 || length > 6) continue;
            if (field.id === SEEK_ID) id = readUnsigned(buf, field.dataStart, length);
            else if (field.id === SEEK_POSITION) position = readUnsigned(buf, field.dataStart, length);
        }
        if (id === CUES && position !== null) return segmentStart + position;
    }
    return null;
}

async function parseMatroska(fh, fileSize) {
    const header = await readEbmlElementAt(fh, 0);
    if (!header || header.id !== EBML_HEADER || header.unknownSize) {
        throw new Error('Not a Matroska file');
    }
    const segmentOffset = header.headerLength + header.size;
    const segment = await readEbmlElementAt(fh, segmentOffset);
    if (!segment || segment.id !== SEGMENT) throw new Error('Matroska Segment not found');
    const segmentStart = segmentOffset + segment.headerLength;
    const segmentEnd = segment.unknownSize ? fileSize : Math.min(fileSize, segmentStart + segment.size);

    const info = {
        container: 'matroska',
        tracksFound: false,
        hasVideo: null,
        tracks: [],
        tracksCrcOffset: null,
        segmentStart,
        segmentEnd,
        firstClusterOffset: null,
        cuesOffset: null,
        durationSec: null
    };
    let position = segmentStart;
    while (position < segmentEnd && position < MKV_SCAN_LIMIT) {
        const el = await readEbmlElementAt(fh, position);
        if (!el) break;
        if (el.id === CLUSTER) {
            info.firstClusterOffset = position;
            break;
        }
        const dataStart = position + el.headerLength;
        if (el.id === TRACKS) {
            if (el.unknownSize || el.size > MKV_TRACKS_MAX) throw new Error('Matroska Tracks element too large');
            const parsed = parseMatroskaTracks(await readAt(fh, dataStart, el.size), dataStart);
            info.tracksFound = true;
            info.hasVideo = parsed.tracks.some((track) => track.type === 1);
            info.tracks = parsed.tracks;
            info.tracksCrcOffset = parsed.tracksCrcOffset;
        } else if (el.id === INFO && !el.unknownSize && el.size <= MKV_SMALL_MASTER_MAX) {
            info.durationSec = parseMatroskaDuration(await readAt(fh, dataStart, el.size));
        } else if (el.id === SEEK_HEAD && !el.unknownSize && el.size <= MKV_SMALL_MASTER_MAX && info.cuesOffset === null) {
            info.cuesOffset = parseSeekHeadCues(await readAt(fh, dataStart, el.size), segmentStart);
        } else if (el.id === CUES) {
            info.cuesOffset = position;
        }
        if (el.unknownSize) break;
        position = dataStart + el.size;
    }
    return info;
}

// ---------------------------------------------------------------- MP4 / MOV

async function readBoxHeaderAt(fh, position, end) {
    if (position + 8 > end) return null;
    const buf = await readAt(fh, position, 16);
    if (buf.length < 8) return null;
    const size32 = buf.readUInt32BE(0);
    const type = buf.toString('latin1', 4, 8);
    let size;
    let headerLength = 8;
    if (size32 === 1) {
        if (buf.length < 16) return null;
        size = Number(buf.readBigUInt64BE(8));
        headerLength = 16;
    } else if (size32 === 0) {
        size = end - position;
    } else {
        size = size32;
    }
    if (size < headerLength || position + size > end) return null;
    return { type, offset: position, size, headerLength, dataStart: position + headerLength, end: position + size };
}

async function* mp4Children(fh, start, end) {
    let position = start;
    let count = 0;
    while (position < end && count++ < MP4_MAX_BOXES) {
        const box = await readBoxHeaderAt(fh, position, end);
        if (!box) return;
        yield box;
        position = box.end;
    }
}

async function findMp4Child(fh, parent, type) {
    for await (const box of mp4Children(fh, parent.dataStart, parent.end)) {
        if (box.type === type) return box;
    }
    return null;
}

async function parseMp4(fh, fileSize) {
    let moov = null;
    for await (const box of mp4Children(fh, 0, fileSize)) {
        if (box.type === 'moov') {
            moov = box;
            break;
        }
    }
    if (!moov) return { container: 'mp4', tracksFound: false, hasVideo: null, traks: [], fragmented: false };

    const traks = [];
    let fragmented = false;
    let durationSec = null;
    for await (const box of mp4Children(fh, moov.dataStart, moov.end)) {
        if (box.type === 'mvex') fragmented = true;
        if (box.type === 'mvhd') durationSec = parseMvhdDuration(await readAt(fh, box.dataStart, 32));
        if (box.type !== 'trak') continue;
        let handler = null;
        const mdia = await findMp4Child(fh, box, 'mdia');
        const hdlr = mdia ? await findMp4Child(fh, mdia, 'hdlr') : null;
        if (hdlr && hdlr.end - hdlr.dataStart >= 12) {
            // version/flags (4), pre_defined or QuickTime component type (4), handler_type (4)
            handler = (await readAt(fh, hdlr.dataStart + 8, 4)).toString('latin1');
        }
        traks.push({ offset: box.offset, handler });
    }
    return {
        container: 'mp4',
        tracksFound: true,
        hasVideo: traks.some((trak) => trak.handler === 'vide'),
        traks,
        fragmented,
        durationSec
    };
}

// mvhd: version(1) flags(3), then 32- or 64-bit times, timescale and duration.
function parseMvhdDuration(buf) {
    if (buf.length < 20) return null;
    let timescale;
    let duration;
    if (buf[0] === 1) {
        if (buf.length < 32) return null;
        timescale = buf.readUInt32BE(20);
        duration = Number(buf.readBigUInt64BE(24));
    } else {
        timescale = buf.readUInt32BE(12);
        duration = buf.readUInt32BE(16);
        if (duration === 0xFFFFFFFF) return null;
    }
    const seconds = duration / timescale;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

// Average bitrate in Mbps from the size and the container's duration, or null.
function averageMbps(info, size) {
    if (!info || !Number.isFinite(info.durationSec) || info.durationSec <= 0) return null;
    return size * 8 / info.durationSec / 1e6;
}

// ---------------------------------------------------------------- probing

async function probeMediaFile(filePath, knownSize) {
    const started = process.hrtime.bigint();
    const fh = await fs.promises.open(filePath, 'r');
    let info;
    try {
        const size = Number.isFinite(knownSize) ? knownSize : (await fh.stat()).size;
        const magic = await readAt(fh, 0, 12);
        if (magic.length >= 4 && magic.readUInt32BE(0) === EBML_HEADER) {
            info = await parseMatroska(fh, size);
        } else if (magic.length >= 8 && MP4_TOP_LEVEL_TYPES.has(magic.toString('latin1', 4, 8))) {
            info = await parseMp4(fh, size);
        } else {
            info = { container: 'other', tracksFound: false, hasVideo: null };
        }
    } finally {
        await fh.close();
    }
    info.parseMs = Number(process.hrtime.bigint() - started) / 1e6;
    return info;
}

function buildAudioPatches(info, mode = DEFAULT_AUDIO_MODE) {
    const patches = [];
    if (!info || mode === 'keep') return patches;

    if (info.container === 'matroska') {
        const audio = (info.tracks || []).filter((track) => track.type === 2);
        for (const track of audio) {
            if (mode === 'void') {
                patches.push({ offset: track.entryOffset, bytes: Buffer.from([EBML_VOID]) });
            } else if (mode === 'type' && track.typeOffset !== null) {
                const bytes = Buffer.alloc(track.typeLength);
                bytes[bytes.length - 1] = MKV_HIDDEN_TRACK_TYPE;
                patches.push({ offset: track.typeOffset, bytes });
                if (track.crcOffset !== null) patches.push({ offset: track.crcOffset, bytes: Buffer.from([EBML_VOID]) });
            } else if (mode === 'codec' && track.codecIdOffset !== null && track.codecIdLength > 0) {
                patches.push({ offset: track.codecIdOffset, bytes: Buffer.alloc(track.codecIdLength, 'X') });
                if (track.crcOffset !== null) patches.push({ offset: track.crcOffset, bytes: Buffer.from([EBML_VOID]) });
            }
        }
        if (patches.length > 0 && info.tracksCrcOffset !== null) {
            patches.push({ offset: info.tracksCrcOffset, bytes: Buffer.from([EBML_VOID]) });
        }
    } else if (info.container === 'mp4' && (mode === 'void' || mode === 'type') && !info.fragmented) {
        // Fragmented MP4 is left alone: moof/trex boxes still name the hidden
        // track and some demuxers reject the whole file when it is missing.
        for (const trak of info.traks || []) {
            if (trak.handler === 'soun') {
                patches.push({ offset: trak.offset + 4, bytes: Buffer.from('free', 'latin1') });
            }
        }
    }
    patches.sort((a, b) => a.offset - b.offset);
    return patches;
}

function createPatchTransform(patches, startOffset) {
    let position = startOffset;
    const patchEnd = patches.reduce((max, patch) => Math.max(max, patch.offset + patch.bytes.length), 0);
    return new Transform({
        highWaterMark: STREAM_HIGH_WATER_MARK,
        transform(chunk, _encoding, callback) {
            const chunkStart = position;
            const chunkEnd = chunkStart + chunk.length;
            position = chunkEnd;
            if (chunkStart >= patchEnd) {
                callback(null, chunk);
                return;
            }
            let out = chunk;
            for (const patch of patches) {
                const from = Math.max(patch.offset, chunkStart);
                const to = Math.min(patch.offset + patch.bytes.length, chunkEnd);
                if (from >= to) continue;
                if (out === chunk) out = Buffer.from(chunk);
                patch.bytes.copy(out, from - chunkStart, from - patch.offset, to - patch.offset);
            }
            callback(null, out);
        }
    });
}

function applyPatches(buffer, patches, startOffset = 0) {
    const out = Buffer.from(buffer);
    for (const patch of patches) {
        const from = Math.max(patch.offset, startOffset);
        const to = Math.min(patch.offset + patch.bytes.length, startOffset + out.length);
        if (from < to) patch.bytes.copy(out, from - startOffset, from - patch.offset, to - patch.offset);
    }
    return out;
}

// ---------------------------------------------------------------- ranges

// Returns null for "serve the whole file", { start, end } for a satisfiable
// single range, or { unsatisfiable: true }.
function parseRangeHeader(header, size) {
    if (typeof header !== 'string') return null;
    const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
    if (!match) return null; // malformed or multiple ranges: ignore Range
    const [, rawStart, rawEnd] = match;
    if (rawStart === '' && rawEnd === '') return null;
    if (rawStart === '') {
        const suffix = Number(rawEnd);
        if (suffix === 0 || size === 0) return { unsatisfiable: true };
        return { start: Math.max(0, size - suffix), end: size - 1 };
    }
    const start = Number(rawStart);
    let end = rawEnd === '' ? size - 1 : Number(rawEnd);
    if (rawEnd !== '' && end < start) return null;
    if (start >= size) return { unsatisfiable: true };
    if (end >= size) end = size - 1;
    return { start, end };
}

// ---------------------------------------------------------------- paths

function validateSegment(segment) {
    if (
        segment === '' ||
        segment.startsWith('.') ||
        segment.endsWith('.') ||
        segment.endsWith(' ') ||
        /[\\/:\0<>"|?*]/.test(segment)
    ) {
        throw new HttpError(400, 'Invalid path');
    }
    return segment;
}

function splitListPath(raw) {
    if (raw === undefined || raw === null) return [];
    if (typeof raw !== 'string') throw new HttpError(400, 'Invalid path');
    if (raw.includes('\0') || raw.includes('\\') || /^[a-zA-Z]:/.test(raw)) throw new HttpError(400, 'Invalid path');
    return raw.split('/').filter((part) => part !== '').map(validateSegment);
}

function splitFileUrlPath(rawPath) {
    const parts = String(rawPath || '').split('/').filter((part) => part !== '');
    if (parts.length === 0) throw new HttpError(404, 'File not found');
    return parts.map((part) => {
        let decoded;
        try {
            decoded = decodeURIComponent(part);
        } catch (_) {
            throw new HttpError(400, 'Invalid path');
        }
        return validateSegment(decoded);
    });
}

function isSkippedName(name) {
    return name.startsWith('.') || SKIPPED_NAMES.has(name.toLowerCase());
}

// Walks root/seg1/seg2/... with lstat so symlinks and junctions are refused.
async function resolveInsideRoot(root, segments) {
    let current = root;
    let stat = await fs.promises.stat(root).catch(() => null);
    if (!stat || !stat.isDirectory()) throw new HttpError(500, 'Library folder not found');
    for (const segment of segments) {
        if (!stat.isDirectory()) throw new HttpError(404, 'Not found');
        current = path.join(current, segment);
        try {
            stat = await fs.promises.lstat(current);
        } catch (err) {
            throw new HttpError(404, 'Not found');
        }
        if (stat.isSymbolicLink()) throw new HttpError(404, 'Not found');
    }
    const relative = path.relative(root, current);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new HttpError(400, 'Invalid path');
    return { absolutePath: current, stat };
}

// ---------------------------------------------------------------- module

// The bitrate cap for streaming to the TV: an explicit option, then
// CKAST_MAX_MBPS, then 25 Mbps. The desktop app marks movies with the same cap.
function resolveMaxMbps(options = {}, env = process.env) {
    if (Number.isFinite(options.maxMbps)) return options.maxMbps;
    return Number(env.CKAST_MAX_MBPS) > 0 ? Number(env.CKAST_MAX_MBPS) : DEFAULT_MAX_MBPS;
}

function registerLaptopLibrary(app, options = {}) {
    // root may be a function, so the desktop app can move the movie folder
    // while the service runs.
    const rootOption = options.root;
    const currentRoot = () => path.resolve(typeof rootOption === 'function' ? rootOption() : rootOption);
    const log = typeof options.log === 'function' ? options.log : () => {};
    const reportError = typeof options.reportError === 'function'
        ? options.reportError
        : (label, err) => console.error(`[${label}]`, err);
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const probeCache = new Map();

    function getMediaInfo(absolutePath, stat) {
        const key = pathKey(absolutePath);
        const cached = probeCache.get(key);
        if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.promise;
        const promise = probeMediaFile(absolutePath, stat.size).catch((err) => ({
            container: 'unknown',
            tracksFound: false,
            hasVideo: null,
            error: err.message
        }));
        probeCache.set(key, { size: stat.size, mtimeMs: stat.mtimeMs, promise });
        return promise;
    }

    // Matroska audio-strip plan, built once per file (reads the cues).
    function getStripPlan(absolutePath, stat, info) {
        const cached = probeCache.get(pathKey(absolutePath));
        if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
            return Promise.resolve({ reason: 'file changed' });
        }
        if (!cached.stripPromise) {
            cached.stripPromise = (async () => {
                const fh = await fs.promises.open(absolutePath, 'r');
                try {
                    return await buildStripPlan(fh, info);
                } finally {
                    await fh.close();
                }
            })().catch((err) => ({ reason: err.message }));
        }
        return cached.stripPromise;
    }

    const maxMbps = resolveMaxMbps(options);
    const warnedNoStrip = new Set();

    function setCommonHeaders(res) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, X-CKast-Audio');
        res.setHeader('Cache-Control', 'no-store');
    }

    function sendError(res, err, label) {
        const status = err instanceof HttpError ? err.status : 500;
        if (!(err instanceof HttpError)) reportError(label, err);
        if (res.headersSent) {
            res.destroy();
            return;
        }
        setCommonHeaders(res);
        res.status(status).json({ error: err instanceof HttpError ? err.message : 'Internal error' });
    }

    async function mapLimit(items, limit, fn) {
        const results = new Array(items.length);
        let next = 0;
        const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
            while (next < items.length) {
                const index = next++;
                results[index] = await fn(items[index]);
            }
        });
        await Promise.all(workers);
        return results;
    }

    app.get('/library/list', async (req, res) => {
        try {
            const segments = splitListPath(req.query.path);
            const { absolutePath, stat } = await resolveInsideRoot(currentRoot(), segments);
            if (!stat.isDirectory()) throw new HttpError(404, 'Not a folder');

            const names = await fs.promises.readdir(absolutePath);
            const candidates = await mapLimit(names.filter((name) => !isSkippedName(name)), LIST_CONCURRENCY, async (name) => {
                const entryPath = path.join(absolutePath, name);
                let entryStat;
                try {
                    entryStat = await fs.promises.lstat(entryPath);
                } catch (_) {
                    return null;
                }
                if (entryStat.isSymbolicLink()) return null;
                if (entryStat.isDirectory()) return { name, isDir: true };
                if (!entryStat.isFile()) return null;
                if (!VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase())) return null;
                const info = await getMediaInfo(entryPath, entryStat);
                if (info.hasVideo === false) return null;
                const mbps = averageMbps(info, entryStat.size);
                if (mbps !== null && mbps > maxMbps) return { name, overLimit: true, mbps: Math.round(mbps) };
                return { name, isDir: false, size: entryStat.size };
            });

            const byName = (a, b) => collator.compare(a.name, b.name);
            const found = candidates.filter(Boolean);
            const entries = found.filter((entry) => !entry.overLimit).sort((a, b) => {
                if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
                return byName(a, b);
            });
            const overLimit = found.filter((entry) => entry.overLimit)
                .sort(byName)
                .map(({ name, mbps }) => ({ name, mbps }));
            setCommonHeaders(res);
            res.json({ path: '/' + segments.join('/'), entries, overLimit, maxMbps });
        } catch (err) {
            sendError(res, err, 'library_list_failed');
        }
    });

    app.use('/library/file', async (req, res) => {
        if (req.method === 'OPTIONS') {
            setCommonHeaders(res);
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Range');
            res.status(204).end();
            return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            setCommonHeaders(res);
            res.setHeader('Allow', 'GET, HEAD, OPTIONS');
            res.status(405).json({ error: 'Method not allowed' });
            return;
        }

        try {
            // CKAST_AUDIO_MODE overrides the default for TV troubleshooting.
            const envMode = AUDIO_MODES.has(process.env.CKAST_AUDIO_MODE) ? process.env.CKAST_AUDIO_MODE : DEFAULT_AUDIO_MODE;
            const mode = req.query.audio === undefined ? envMode : req.query.audio;
            if (typeof mode !== 'string' || !AUDIO_MODES.has(mode)) throw new HttpError(400, 'audio must be void, type, codec or keep');

            const segments = splitFileUrlPath(req.path);
            const { absolutePath, stat } = await resolveInsideRoot(currentRoot(), segments);
            if (!stat.isFile()) throw new HttpError(404, 'File not found');
            const extension = path.extname(absolutePath).toLowerCase();
            if (!VIDEO_EXTENSIONS.has(extension)) throw new HttpError(404, 'File not found');

            const size = stat.size;
            const relativeName = segments.join('/');
            const info = mode === 'keep' ? null : await getMediaInfo(absolutePath, stat);
            let strip = null;
            let patches = [];
            if (mode === 'void' && info.container === 'matroska') {
                // Header-only voiding breaks Matroska demuxers: the blocks have
                // to go too, so it's the full strip or nothing.
                const built = await getStripPlan(absolutePath, stat, info);
                strip = built.plan || null;
                if (!strip && built.reason !== 'no audio tracks' && !warnedNoStrip.has(absolutePath)) {
                    warnedNoStrip.add(absolutePath);
                    log(`[CKast Library] can't hide the audio in ${relativeName} (${built.reason}); the TV will play its sound too`);
                }
            } else if (info) {
                patches = buildAudioPatches(info, mode);
            }
            const range = parseRangeHeader(req.headers.range, size);

            setCommonHeaders(res);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('X-CKast-Audio', strip || patches.length > 0 ? 'hidden' : 'unchanged');

            if (range && range.unsatisfiable) {
                res.setHeader('Content-Range', `bytes */${size}`);
                res.status(416).json({ error: 'Range not satisfiable' });
                return;
            }

            res.setHeader('Content-Type', CONTENT_TYPES[extension] || 'application/octet-stream');
            const start = range ? range.start : 0;
            const end = range ? range.end : size - 1;
            const length = size === 0 ? 0 : end - start + 1;
            if (range) {
                res.status(206);
                res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
            } else {
                res.status(200);
            }
            res.setHeader('Content-Length', String(length));

            if (req.method === 'HEAD' || length === 0) {
                res.end();
                return;
            }

            const how = strip ? 'audio blanked as it streams' : `${patches.length} patch${patches.length === 1 ? '' : 'es'}`;
            log(`[CKast Library] streaming ${relativeName} from byte ${start} (audio=${mode}, ${how})`);

            // Opened before the read stream so a failure here sends a clean 500.
            const stripFh = strip ? await fs.promises.open(absolutePath, 'r') : null;
            const lostBefore = strip ? strip.lostAt : null;
            const source = fs.createReadStream(absolutePath, { start, end, highWaterMark: STREAM_HIGH_WATER_MARK });
            watchStreamRate(source, relativeName, log);
            const overlapping = patches.filter((patch) => patch.offset <= end && patch.offset + patch.bytes.length > start);
            let stages = [source, res];
            if (strip) stages = [source, createStripTransform(strip, stripFh, start, STREAM_HIGH_WATER_MARK), res];
            else if (overlapping.length > 0) stages = [source, createPatchTransform(overlapping, start), res];
            pipeline(...stages, (err) => {
                if (stripFh) stripFh.close().catch(() => {});
                if (strip && strip.lostAt !== lostBefore) {
                    log(`[CKast Library] ${relativeName}: unreadable layout from byte ${strip.lostAt}; audio after it is not hidden`);
                }
                if (!err) return;
                if (err.code === 'ERR_STREAM_PREMATURE_CLOSE' || res.destroyed || req.destroyed) return;
                reportError('library_stream_failed', err);
            });
        } catch (err) {
            sendError(res, err, 'library_file_failed');
        }
    });

    return {
        get root() { return currentRoot(); },
        clearCache: () => probeCache.clear()
    };
}

// How fast the TV actually pulls the file (Wi-Fi is the usual limit): one
// line every 15 s for the first minute of a stream, and a summary when it ends.
const RATE_TICK_MS = 15000, RATE_TICKS = 4, RATE_MIN_SUMMARY_MS = 3000;
function watchStreamRate(source, name, log) {
    const mbps = (bytes, ms) => (bytes * 8 / 1e6 / (ms / 1000)).toFixed(1);
    const startedAt = Date.now();
    let total = 0, tickBytes = 0, ticks = 0;
    source.on('data', (chunk) => { total += chunk.length; tickBytes += chunk.length; });
    const timer = setInterval(() => {
        log(`[CKast Library] TV pulling ${mbps(tickBytes, RATE_TICK_MS)} Mbps (${name})`);
        tickBytes = 0;
        if (++ticks >= RATE_TICKS) clearInterval(timer);
    }, RATE_TICK_MS);
    timer.unref?.();
    source.on('close', () => {
        clearInterval(timer);
        const ms = Date.now() - startedAt;
        if (ms >= RATE_MIN_SUMMARY_MS) log(`[CKast Library] stream ended: ${(total / 1e6).toFixed(0)} MB in ${(ms / 1000).toFixed(0)} s, avg ${mbps(total, ms)} Mbps (${name})`);
    });
}

module.exports = {
    registerLaptopLibrary,
    resolveMaxMbps,
    averageMbps,
    probeMediaFile,
    buildAudioPatches,
    applyPatches,
    parseRangeHeader,
    AUDIO_MODES,
    DEFAULT_AUDIO_MODE,
    DEFAULT_MAX_MBPS,
    VIDEO_EXTENSIONS,
    CONTENT_TYPES
};
