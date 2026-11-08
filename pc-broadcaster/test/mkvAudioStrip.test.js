'use strict';

// Matroska audio stripping (audio elements -> same-size EBML Void, patched
// while streaming) and the TV list's bitrate cap.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const test = require('node:test');
const express = require('express');

const { registerLaptopLibrary } = require('../lib/laptopLibrary');

// ------------------------------------------------------------ EBML tree builder

function idBytes(id) {
    const bytes = [];
    for (let value = id; value > 0; value = Math.floor(value / 256)) bytes.unshift(value & 0xFF);
    return Buffer.from(bytes);
}

function sizeBytes(size) {
    const buf = Buffer.alloc(8);
    buf[0] = 0x01;
    for (let i = 7, value = size; i >= 1; i--, value = Math.floor(value / 256)) buf[i] = value & 0xFF;
    return buf;
}

const UNKNOWN_SIZE = Buffer.from([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);

// node: { id, content: Buffer | node[], mark?, unknownSize? }
function n(id, content, mark) {
    return { id, content, mark };
}

function uint(id, value, bytes = 1) {
    const buf = Buffer.alloc(bytes);
    for (let i = bytes - 1, v = value; i >= 0; i--, v = Math.floor(v / 256)) buf[i] = v & 0xFF;
    return n(id, buf);
}

function float64(id, value) {
    const buf = Buffer.alloc(8);
    buf.writeDoubleBE(value);
    return n(id, buf);
}

function serialize(node, at, marks) {
    const head = idBytes(node.id);
    const headerLength = head.length + 8;
    let data;
    if (Buffer.isBuffer(node.content)) {
        data = node.content;
    } else {
        const parts = [];
        let pos = at + headerLength;
        for (const child of node.content) {
            const bytes = serialize(child, pos, marks);
            parts.push(bytes);
            pos += bytes.length;
        }
        data = Buffer.concat(parts);
    }
    if (node.mark) (marks[node.mark] = marks[node.mark] || []).push(at);
    return Buffer.concat([head, node.unknownSize ? UNKNOWN_SIZE : sizeBytes(data.length), data]);
}

// Block payload: track number VINT, timecode (2), flags (1), then frame bytes
// full of 0xA3 / 0xEC so stray ID-looking bytes inside frames are exercised.
function blockData(track, frameBytes) {
    const frame = Buffer.alloc(frameBytes);
    for (let i = 0; i < frame.length; i++) frame[i] = i % 3 === 0 ? 0xA3 : i % 3 === 1 ? 0xEC : 0xA0;
    return Buffer.concat([Buffer.from([0x80 | track, 0, 0, 0x80]), frame]);
}

const VIDEO = 1;
const AUDIO_A = 2;
const AUDIO_B = 3;
const KB = 1024;

function simpleBlock(track, bytes) {
    return n(0xA3, blockData(track, bytes), track === VIDEO ? undefined : 'audio');
}

function blockGroup(track, bytes, { referenceFirst = false } = {}) {
    const block = n(0xA1, blockData(track, bytes));
    const extra = n(0xFB, Buffer.from([0x81])); // ReferenceBlock
    return n(0xA0, referenceFirst ? [extra, block] : [block, n(0x9B, Buffer.from([0x20]))], track === VIDEO ? undefined : 'audio');
}

function buildStripFixture({ durationMs = 10000, unknownSizeCluster = false } = {}) {
    const clusters = [
        n(0x1F43B675, [
            n(0xBF, Buffer.from([1, 2, 3, 4]), 'clusterCrc'),
            uint(0xE7, 0),
            simpleBlock(VIDEO, 600 * KB),
            simpleBlock(AUDIO_A, 1 * KB),
            blockGroup(AUDIO_B, 2 * KB),
            blockGroup(VIDEO, 700 * KB, { referenceFirst: true }),
            simpleBlock(AUDIO_A, 1 * KB)
        ], 'cluster'),
        n(0x1F43B675, [
            uint(0xE7, 10),
            simpleBlock(VIDEO, 1536 * KB),
            simpleBlock(AUDIO_B, 1 * KB),
            simpleBlock(AUDIO_B, 1 * KB),
            n(0xEC, Buffer.alloc(16)), // an existing Void stays as it is
            simpleBlock(AUDIO_A, 1 * KB),
            simpleBlock(VIDEO, 200 * KB)
        ], 'cluster'),
        n(0x1F43B675, [
            uint(0xE7, 20),
            ...Array.from({ length: 240 }, (_, i) => (i % 2 === 0 ? simpleBlock(VIDEO, 5 * KB) : simpleBlock(i % 4 === 1 ? AUDIO_A : AUDIO_B, 3 * KB)))
        ], 'cluster')
    ];
    if (unknownSizeCluster) clusters[0].unknownSize = true;

    const build = (clusterPositions, cuesPosition) => {
        const cues = n(0x1C53BB6B, [
            n(0xBF, Buffer.from([9, 9, 9, 9]), 'cuesCrc'),
            n(0xBB, [uint(0xB3, 0), n(0xB7, [uint(0xF7, VIDEO), uint(0xF1, clusterPositions[0], 4)])]),
            n(0xBB, [uint(0xB3, 5), n(0xB7, [uint(0xF7, AUDIO_A), uint(0xF1, clusterPositions[0], 4)])], 'cuePointAudio'),
            n(0xBB, [
                uint(0xB3, 10),
                n(0xB7, [uint(0xF7, VIDEO), uint(0xF1, clusterPositions[1], 4)]),
                n(0xB7, [uint(0xF7, AUDIO_B), uint(0xF1, clusterPositions[1], 4)], 'cueTrackAudio')
            ]),
            n(0xBB, [uint(0xB3, 20), n(0xB7, [uint(0xF7, VIDEO), uint(0xF1, clusterPositions[2], 4)])])
        ], 'cues');
        const segment = n(0x18538067, [
            n(0x114D9B74, [n(0x4DBB, [n(0x53AB, idBytes(0x1C53BB6B)), uint(0x53AC, cuesPosition, 4)])]),
            n(0x1549A966, [uint(0x2AD7B1, 1000000, 3), float64(0x4489, durationMs)]),
            n(0x1654AE6B, [
                n(0xBF, Buffer.from([5, 6, 7, 8]), 'tracksCrc'),
                n(0xAE, [uint(0xD7, VIDEO), uint(0x83, 1), n(0x86, Buffer.from('V_MPEG4/ISO/AVC'))]),
                n(0xAE, [uint(0xD7, AUDIO_A), uint(0x83, 2), n(0x86, Buffer.from('A_AAC'))], 'audioEntry'),
                n(0xAE, [uint(0xD7, AUDIO_B), uint(0x83, 2), n(0x86, Buffer.from('A_DTS'))], 'audioEntry')
            ]),
            ...clusters,
            cues
        ], 'segment');
        const header = serialize(n(0x1A45DFA3, [n(0x4282, Buffer.from('matroska'))]), 0, {});
        const marks = {};
        const body = serialize(segment, header.length, marks);
        return { file: Buffer.concat([header, body]), marks, segmentDataStart: header.length + 4 + 8 };
    };

    // Two passes: every position is fixed-width, so the layout doesn't move.
    const first = build([0, 0, 0], 0);
    const rel = (offset) => offset - first.segmentDataStart;
    const final = build(first.marks.cluster.map(rel), rel(first.marks.cues[0]));
    assert.ok(final.file.length === first.file.length && final.marks.cues[0] === first.marks.cues[0]);

    const m = final.marks;
    const voided = [
        ...m.audioEntry, ...m.tracksCrc, ...m.clusterCrc, ...m.audio,
        ...m.cuePointAudio, ...m.cueTrackAudio, ...m.cuesCrc
    ];
    const expected = Buffer.from(final.file);
    for (const offset of voided) expected[offset] = 0xEC;
    return { file: final.file, expected, marks: m, voided };
}

function buildMp4WithDuration(timescale, duration, mdatBytes) {
    const box = (type, ...children) => {
        const data = Buffer.concat(children);
        const head = Buffer.alloc(8);
        head.writeUInt32BE(8 + data.length, 0);
        head.write(type, 4, 'latin1');
        return Buffer.concat([head, data]);
    };
    const mvhd = Buffer.alloc(100);
    mvhd.writeUInt32BE(timescale, 12);
    mvhd.writeUInt32BE(duration, 16);
    const hdlr = Buffer.alloc(25);
    hdlr.write('vide', 8, 'latin1');
    const trak = box('trak', box('mdia', box('hdlr', hdlr)));
    return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isom', 'latin1')), box('moov', box('mvhd', mvhd), trak), box('mdat', Buffer.alloc(mdatBytes))]);
}

// ------------------------------------------------------------ server

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-mkv-strip-'));
const fixture = buildStripFixture({ durationMs: 10000 });
const heavy = buildStripFixture({ durationMs: 500 });
const live = buildStripFixture({ unknownSizeCluster: true });
fs.writeFileSync(path.join(root, 'Film.mkv'), fixture.file);
fs.writeFileSync(path.join(root, 'Heavy.mkv'), heavy.file);
fs.writeFileSync(path.join(root, 'Live.mkv'), live.file);
fs.writeFileSync(path.join(root, 'Heavy.mp4'), buildMp4WithDuration(1000, 10, 100 * KB));
fs.writeFileSync(path.join(root, 'Light.mp4'), buildMp4WithDuration(1000, 60000, 100 * KB));

let server;
let baseUrl;
const logs = [];
const errors = [];

test.before(async () => {
    const app = express();
    registerLaptopLibrary(app, { root, log: (line) => logs.push(line), reportError: (label, err) => errors.push([label, err]) });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
});

async function get(name, headers = {}, query = '') {
    const response = await fetch(`${baseUrl}/library/file/${encodeURIComponent(name)}${query}`, { headers });
    return { response, body: Buffer.from(await response.arrayBuffer()) };
}

// ------------------------------------------------------------ tests

test('fixture sanity: the expected bytes differ from the file only at element IDs', () => {
    assert.strictEqual(fixture.marks.audio.length, 2 + 1 + 3 + 120);
    for (const offset of fixture.voided) assert.notStrictEqual(fixture.file[offset], 0xEC);
    assert.ok(fixture.file.length > 3 * 1024 * 1024, 'spans several 1 MB read chunks');
});

test('default mode blanks every audio element and nothing else, keeping the size', async () => {
    const { response, body } = await get('Film.mkv');
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('x-ckast-audio'), 'hidden');
    assert.strictEqual(body.length, fixture.file.length);
    let differing = 0;
    for (let i = 0; i < body.length; i++) if (body[i] !== fixture.file[i]) differing++;
    assert.strictEqual(differing, fixture.voided.length);
    assert.ok(body.equals(fixture.expected));
    assert.ok(logs.some((line) => /Film\.mkv from byte 0 \(audio=void, audio blanked as it streams\)/.test(line)));
});

test('any byte range matches the same slice of the full stripped file', async () => {
    const m = fixture.marks;
    const size = fixture.file.length;
    const ranges = [
        [m.audio[0], m.audio[0]],
        [m.audio[0] - 1, m.audio[0] + 1],
        [m.cluster[1] + 300 * KB, m.cluster[1] + 1700 * KB],       // starts inside a big video block
        [m.audio[3] + 1, size - 1],                                // starts one byte after an audio ID
        [m.cluster[2] - 7, m.cluster[2] + 64 * KB],                // straddles a cluster start
        [m.cluster[2] + 123457, size - 1],                         // mid-cluster, many small blocks
        [m.cueTrackAudio[0] - 3, size - 1],                        // the cues
        [1 * 1024 * 1024 - 5, 2 * 1024 * 1024 + 5]
    ];
    for (const [start, end] of ranges) {
        const { response, body } = await get('Film.mkv', { Range: `bytes=${start}-${end}` });
        assert.strictEqual(response.status, 206, `${start}-${end}`);
        assert.ok(body.equals(fixture.expected.subarray(start, end + 1)), `range ${start}-${end}`);
    }
    const suffix = await get('Film.mkv', { Range: 'bytes=-5000' });
    assert.ok(suffix.body.equals(fixture.expected.subarray(size - 5000)));
});

test('parallel range requests on the same file stay correct', async () => {
    const m = fixture.marks;
    const starts = [0, m.cluster[1] + 5, m.cluster[2] + 999, m.audio[10], m.cluster[0] + 40];
    const results = await Promise.all(starts.map((start) => get('Film.mkv', { Range: `bytes=${start}-` })));
    results.forEach(({ body }, i) => assert.ok(body.equals(fixture.expected.subarray(starts[i])), `start ${starts[i]}`));
    assert.deepStrictEqual(errors, []);
});

test('other modes still work on the same file', async () => {
    const keep = await get('Film.mkv', {}, '?audio=keep');
    assert.ok(keep.body.equals(fixture.file));
    const typed = await get('Film.mkv', {}, '?audio=type');
    assert.strictEqual(typed.response.headers.get('x-ckast-audio'), 'hidden');
    assert.strictEqual(typed.body[fixture.marks.audio[0]], 0xA3, 'type mode leaves blocks alone');
});

test('a file it cannot strip is served unchanged, with one log line', async () => {
    const before = logs.length;
    const first = await get('Live.mkv');
    const second = await get('Live.mkv', { Range: 'bytes=100-' });
    assert.strictEqual(first.response.headers.get('x-ckast-audio'), 'unchanged');
    assert.ok(first.body.equals(live.file));
    assert.ok(second.body.equals(live.file.subarray(100)));
    const warnings = logs.slice(before).filter((line) => /can't hide the audio in Live\.mkv \(clusters of unknown size\)/.test(line));
    assert.strictEqual(warnings.length, 1);
});

test('list leaves out files above 25 Mbps and names them separately', async () => {
    const body = await (await fetch(`${baseUrl}/library/list?path=`)).json();
    assert.deepStrictEqual(body.entries.map((entry) => entry.name), ['Film.mkv', 'Light.mp4', 'Live.mkv']);
    assert.strictEqual(body.maxMbps, 25);
    assert.deepStrictEqual(body.overLimit.map((entry) => entry.name), ['Heavy.mkv', 'Heavy.mp4']);
    const heavyMbps = Math.round(heavy.file.length * 8 / 0.5 / 1e6);
    assert.strictEqual(body.overLimit[0].mbps, heavyMbps);
    assert.ok(heavyMbps > 25);
    // Hidden from the list only; the file itself still streams (e.g. a saved link).
    assert.strictEqual((await get('Heavy.mkv', { Range: 'bytes=0-9' })).response.status, 206);
});

test('the cap can be changed (maxMbps option)', async () => {
    const app = express();
    registerLaptopLibrary(app, { root, maxMbps: 1000 });
    const other = http.createServer(app);
    await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
    try {
        const body = await (await fetch(`http://127.0.0.1:${other.address().port}/library/list?path=`)).json();
        assert.deepStrictEqual(body.overLimit, []);
        assert.strictEqual(body.entries.length, 5);
    } finally {
        await new Promise((resolve) => other.close(resolve));
    }
});
