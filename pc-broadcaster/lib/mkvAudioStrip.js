'use strict';

// Hides a Matroska file's audio from the TV without moving a single byte.
//
// Each audio element gets its one-byte EBML ID rewritten to Void (0xEC):
//   - audio TrackEntry (0xAE) in Tracks
//   - audio SimpleBlock (0xA3) and BlockGroup (0xA0) inside every Cluster
//   - CueTrackPositions (0xB7) of audio tracks, or the whole CuePoint (0xBB)
//     when it only indexes audio
//   - CRC-32 (0xBF) children of Tracks, Cues and Clusters (they no longer match)
// The size field after each ID is untouched, so each Void covers exactly the
// bytes the element did: file size, cluster offsets, SeekHead and Cues all
// stay valid, and the TV's demuxer sees a plain video-only file.
//
// Track headers and cues are patched from a list built once per file.
// Clusters are patched as they stream, one read chunk at a time.

const { Transform } = require('stream');
const {
    readAt,
    readEbmlElement,
    readEbmlElementAt,
    readEbmlSize,
    readUnsigned,
    ebmlChildren
} = require('./ebml');

const EBML_VOID = 0xEC;
const CRC32 = 0xBF;
const CLUSTER = 0x1F43B675;
const CUES = 0x1C53BB6B;
const CUE_POINT = 0xBB;
const CUE_TRACK_POSITIONS = 0xB7;
const CUE_TRACK = 0xF7;
const CUE_CLUSTER_POSITION = 0xF1;
const SIMPLE_BLOCK = 0xA3;
const BLOCK_GROUP = 0xA0;
const BLOCK = 0xA1;

// Elements that may sit directly inside a Segment.
const TOP_LEVEL_IDS = new Set([
    CLUSTER, CUES, EBML_VOID, CRC32,
    0x114D9B74, // SeekHead
    0x1549A966, // Info
    0x1654AE6B, // Tracks
    0x1254C367, // Tags
    0x1043A770, // Chapters
    0x1941A469  // Attachments
]);

const MAX_CUES_BYTES = 64 * 1024 * 1024;
const BLOCK_GROUP_MAX_CHILDREN = 16;
const HEADER_PEEK = 24; // ID (<=4) + size (<=8) + block track number (<=8)

function upperBound(sorted, value) {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] <= value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

class MkvStripPlan {
    constructor({ audioTracks, staticPatches, firstClusterOffset, segmentEnd, clusterSeeds }) {
        this.audioTracks = audioTracks;
        this.staticPatches = staticPatches; // sorted offsets
        this.firstClusterOffset = firstClusterOffset;
        this.segmentEnd = segmentEnd;
        // Known (or, for cue seeds, likely) top-level element starts, sorted.
        const seeds = clusterSeeds.filter((offset) => offset > firstClusterOffset && offset < segmentEnd);
        this.starts = [...new Set([firstClusterOffset, ...seeds])].sort((a, b) => a - b);
        this.unverified = new Set(seeds);
        this.headers = new Map();
        this.lostAt = null;
    }

    insertStart(offset) {
        const index = upperBound(this.starts, offset);
        if (this.starts[index - 1] !== offset) this.starts.splice(index, 0, offset);
    }

    removeStart(offset) {
        const index = upperBound(this.starts, offset) - 1;
        if (this.starts[index] === offset) this.starts.splice(index, 1);
    }

    async topLevelAt(offset, peek) {
        if (this.headers.has(offset)) return this.headers.get(offset);
        const raw = readEbmlElement(await peek(offset, 12), 0);
        let el = null;
        if (raw && !raw.unknownSize && TOP_LEVEL_IDS.has(raw.id)) {
            // A cue seed only counts if a Cluster really starts there.
            if (!this.unverified.has(offset) || raw.id === CLUSTER) {
                el = { offset, id: raw.id, dataStart: offset + raw.headerLength, end: offset + raw.headerLength + raw.size };
            }
        }
        this.unverified.delete(offset);
        this.headers.set(offset, el);
        return el;
    }

    // The top-level element containing `pos`, { skipTo } while still in the
    // header area (patched statically), or null when the layout is unknown.
    async locate(pos, peek) {
        if (pos < this.firstClusterOffset) return { skipTo: this.firstClusterOffset };
        if (pos >= this.segmentEnd) return null;
        for (;;) {
            const start = this.starts[upperBound(this.starts, pos) - 1];
            let el = await this.topLevelAt(start, peek);
            if (!el) {
                if (start === this.firstClusterOffset) return this.lost(pos);
                this.removeStart(start);
                continue;
            }
            while (el.end <= pos) {
                if (el.end >= this.segmentEnd) return null;
                const next = await this.topLevelAt(el.end, peek);
                if (!next) return this.lost(el.end);
                this.insertStart(el.end);
                el = next;
            }
            return el;
        }
    }

    // Unreadable layout (e.g. a live-style cluster of unknown size): blocks
    // from here on are served unpatched. Remembered so the server can log it.
    lost(offset) {
        if (this.lostAt === null || offset < this.lostAt) this.lostAt = offset;
        return null;
    }

    isAudioTrack(buf, off) {
        const track = readEbmlSize(buf, off);
        return !!track && !track.unknown && this.audioTracks.has(track.value);
    }

    async blockGroupIsAudio(start, end, peek) {
        let pos = start;
        for (let i = 0; i < BLOCK_GROUP_MAX_CHILDREN && pos < end; i++) {
            const buf = await peek(pos, HEADER_PEEK);
            const child = readEbmlElement(buf, 0);
            if (!child || child.unknownSize) return false;
            if (child.id === BLOCK) return this.isAudioTrack(buf, child.headerLength);
            pos += child.headerLength + child.size;
        }
        return false;
    }

    // Adds the offsets of audio blocks (and CRC-32) that start in [from, to).
    async patchCluster(cluster, from, to, peek, state, out) {
        let next = cluster.dataStart;
        if (state.cluster === cluster.offset && state.scannedTo <= from) next = state.next;
        const end = Math.min(cluster.end, to);
        while (next < end) {
            const buf = await peek(next, HEADER_PEEK);
            const child = readEbmlElement(buf, 0);
            const childEnd = child ? next + child.headerLength + child.size : Infinity;
            if (!child || child.unknownSize || childEnd > cluster.end) {
                next = cluster.end; // damaged cluster: leave the rest alone
                break;
            }
            if (next >= from) {
                if (child.id === CRC32) {
                    out.push(next);
                } else if (child.id === SIMPLE_BLOCK) {
                    if (this.isAudioTrack(buf, child.headerLength)) out.push(next);
                } else if (child.id === BLOCK_GROUP) {
                    if (await this.blockGroupIsAudio(next + child.headerLength, childEnd, peek)) out.push(next);
                }
            }
            next = childEnd;
        }
        state.cluster = cluster.offset;
        state.next = next;
        state.scannedTo = to;
    }

    // Offsets in [a, b) whose byte must become EBML Void, ascending.
    async patchOffsets(a, b, peek, state) {
        const out = [];
        for (let i = upperBound(this.staticPatches, a - 1); i < this.staticPatches.length && this.staticPatches[i] < b; i++) {
            out.push(this.staticPatches[i]);
        }
        let pos = a;
        while (pos < b) {
            const found = await this.locate(pos, peek);
            if (!found) break;
            if (found.skipTo !== undefined) {
                pos = found.skipTo;
                continue;
            }
            if (found.id === CLUSTER) await this.patchCluster(found, pos, b, peek, state, out);
            pos = found.end;
        }
        return out.sort((x, y) => x - y);
    }
}

async function parseCues(fh, offset, segmentStart, audioTracks) {
    const patches = [];
    const clusterSeeds = [];
    const el = await readEbmlElementAt(fh, offset);
    if (!el || el.id !== CUES || el.unknownSize || el.size > MAX_CUES_BYTES) return { patches, clusterSeeds };
    const dataStart = offset + el.headerLength;
    const buf = await readAt(fh, dataStart, el.size);
    let crcOffset = null;
    for (const point of ebmlChildren(buf, 0, buf.length)) {
        if (point.id === CRC32) crcOffset = dataStart + point.offset;
        if (point.id !== CUE_POINT) continue;
        const positions = [];
        let pointCrc = null;
        for (const child of ebmlChildren(buf, point.dataStart, point.dataEnd)) {
            if (child.id === CRC32) pointCrc = dataStart + child.offset;
            if (child.id !== CUE_TRACK_POSITIONS) continue;
            const entry = { offset: dataStart + child.offset, track: null, cluster: null };
            for (const field of ebmlChildren(buf, child.dataStart, child.dataEnd)) {
                const length = field.dataEnd - field.dataStart;
                if (length < 1 || length > 6) continue;
                if (field.id === CUE_TRACK) entry.track = readUnsigned(buf, field.dataStart, length);
                else if (field.id === CUE_CLUSTER_POSITION) entry.cluster = readUnsigned(buf, field.dataStart, length);
            }
            positions.push(entry);
        }
        const audio = positions.filter((entry) => audioTracks.has(entry.track));
        if (audio.length > 0 && audio.length === positions.length) {
            patches.push(dataStart + point.offset);
        } else {
            for (const entry of audio) patches.push(entry.offset);
            if (audio.length > 0 && pointCrc !== null) patches.push(pointCrc);
        }
        for (const entry of positions) {
            if (entry.cluster !== null) clusterSeeds.push(segmentStart + entry.cluster);
        }
    }
    if (patches.length > 0 && crcOffset !== null) patches.push(crcOffset);
    return { patches, clusterSeeds };
}

// Returns { plan } or { reason } when the file can't be stripped safely.
async function buildStripPlan(fh, info) {
    if (!info || info.container !== 'matroska' || !info.tracksFound) return { reason: 'no Matroska track list' };
    const audio = info.tracks.filter((track) => track.type === 2);
    if (audio.length === 0) return { reason: 'no audio tracks' };
    if (audio.some((track) => track.number === null)) return { reason: 'audio track without a number' };
    if (info.firstClusterOffset === null) return { reason: 'no clusters found' };
    const first = await readEbmlElementAt(fh, info.firstClusterOffset);
    if (!first || first.id !== CLUSTER || first.unknownSize) return { reason: 'clusters of unknown size' };

    const audioTracks = new Set(audio.map((track) => track.number));
    const staticPatches = audio.map((track) => track.entryOffset);
    if (info.tracksCrcOffset !== null) staticPatches.push(info.tracksCrcOffset);
    let clusterSeeds = [];
    if (info.cuesOffset !== null) {
        const cues = await parseCues(fh, info.cuesOffset, info.segmentStart, audioTracks);
        staticPatches.push(...cues.patches);
        clusterSeeds = cues.clusterSeeds;
    }
    return {
        plan: new MkvStripPlan({
            audioTracks,
            staticPatches: [...new Set(staticPatches)].sort((a, b) => a - b),
            firstClusterOffset: info.firstClusterOffset,
            segmentEnd: info.segmentEnd,
            clusterSeeds
        })
    };
}

function createStripTransform(plan, fh, startOffset, highWaterMark) {
    let position = startOffset;
    const state = { cluster: -1, next: 0, scannedTo: 0 };
    return new Transform({
        highWaterMark,
        transform(chunk, _encoding, callback) {
            const a = position;
            const b = a + chunk.length;
            position = b;
            const peek = (pos, length) => (pos >= a && pos + length <= b
                ? Promise.resolve(chunk.subarray(pos - a, pos - a + length))
                : readAt(fh, pos, length));
            plan.patchOffsets(a, b, peek, state).then((offsets) => {
                if (offsets.length === 0) {
                    callback(null, chunk);
                    return;
                }
                const out = Buffer.from(chunk);
                for (const offset of offsets) out[offset - a] = EBML_VOID;
                callback(null, out);
            }, callback);
        }
    });
}

module.exports = { buildStripPlan, createStripTransform, MkvStripPlan };
