'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const test = require('node:test');
const { spawn, spawnSync } = require('child_process');
const express = require('express');

const {
    registerLaptopLibrary,
    probeMediaFile,
    buildAudioPatches,
    parseRangeHeader,
    DEFAULT_AUDIO_MODE
} = require('../lib/laptopLibrary');

// ------------------------------------------------------------ EBML builders

function idBytes(id) {
    const bytes = [];
    let value = id;
    while (value > 0) {
        bytes.unshift(value & 0xFF);
        value = Math.floor(value / 256);
    }
    return Buffer.from(bytes);
}

function sizeBytes(size) {
    // Always 8-byte sizes: simple and exercises multi-byte VINT decoding.
    const buf = Buffer.alloc(8);
    buf[0] = 0x01;
    let value = size;
    for (let i = 7; i >= 1; i--) {
        buf[i] = value & 0xFF;
        value = Math.floor(value / 256);
    }
    return buf;
}

function ebml(id, ...children) {
    const data = Buffer.concat(children.map((child) => (Buffer.isBuffer(child) ? child : Buffer.from(child))));
    return Buffer.concat([idBytes(id), sizeBytes(data.length), data]);
}

function ebmlUint(id, value) {
    return Buffer.concat([idBytes(id), Buffer.from([0x81, value])]);
}

function ebmlString(id, text) {
    return ebml(id, Buffer.from(text, 'latin1'));
}

const UNKNOWN_SIZE = Buffer.from([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);

function trackEntry(number, type, codec) {
    return ebml(0xAE, ebmlUint(0xD7, number), ebmlUint(0x83, type), ebmlString(0x86, codec));
}

function buildMkv({ tracks, crc = true }) {
    const header = ebml(0x1A45DFA3, ebmlString(0x4282, 'matroska'), ebmlUint(0x4287, 4));
    const entries = tracks.map(([number, type, codec]) => trackEntry(number, type, codec));
    const tracksChildren = crc ? [ebml(0xBF, Buffer.from([1, 2, 3, 4])), ...entries] : entries;
    const tracksElement = ebml(0x1654AE6B, ...tracksChildren);
    const info = ebml(0x1549A966, ebmlUint(0x2AD7B1, 1));
    const voidEl = ebml(0xEC, Buffer.alloc(20));
    const blocks = tracks.map(([number]) => ebml(0xA3, Buffer.from([0x80 | number, 0, 0, 0x80, 0xAA, 0xBB, 0xCC])));
    const cluster = ebml(0x1F43B675, ebmlUint(0xE7, 0), ...blocks);
    const segmentData = Buffer.concat([info, voidEl, tracksElement, cluster]);
    const file = Buffer.concat([header, idBytes(0x18538067), UNKNOWN_SIZE, segmentData]);
    return { file, entries, tracksElement };
}

// ------------------------------------------------------------ MP4 builders

function box(type, ...children) {
    const data = Buffer.concat(children);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + data.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data]);
}

function box64(type, data) {
    const head = Buffer.alloc(16);
    head.writeUInt32BE(1, 0);
    head.write(type, 4, 'latin1');
    head.writeBigUInt64BE(BigInt(16 + data.length), 8);
    return Buffer.concat([head, data]);
}

function hdlr(handler) {
    const data = Buffer.alloc(25);
    data.write(handler, 8, 'latin1');
    return box('hdlr', data);
}

function trak(handler) {
    return box('trak', box('tkhd', Buffer.alloc(84)), box('mdia', box('mdhd', Buffer.alloc(24)), hdlr(handler), box('minf', Buffer.alloc(8))));
}

function buildMp4MoovAtEnd(handlers) {
    const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomiso2', 'latin1'));
    const mdat = box64('mdat', Buffer.alloc(4096, 0x55));
    const moov = box('moov', box('mvhd', Buffer.alloc(100)), ...handlers.map(trak));
    return Buffer.concat([ftyp, mdat, moov]);
}

function buildMp4MoovFirstSizeZeroMdat(handlers) {
    const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomiso2', 'latin1'));
    const moov = box('moov', box('mvhd', Buffer.alloc(100)), ...handlers.map(trak));
    const mdatHead = Buffer.alloc(8);
    mdatHead.write('mdat', 4, 'latin1'); // size 0: extends to end of file
    return Buffer.concat([ftyp, moov, mdatHead, Buffer.alloc(2048, 0x66)]);
}

function trakOffsets(file) {
    const offsets = [];
    let index = -1;
    while ((index = file.indexOf('trak', index + 1, 'latin1')) !== -1) offsets.push(index - 4);
    return offsets;
}

// ------------------------------------------------------------ fixture setup

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-laptop-library-'));
const mkv = buildMkv({ tracks: [[1, 1, 'V_MPEG4/ISO/AVC'], [2, 2, 'A_AAC'], [3, 2, 'A_AC3']] });
const audioOnlyMkv = buildMkv({ tracks: [[1, 2, 'A_TRUEHD']] });
const mp4 = buildMp4MoovAtEnd(['vide', 'soun']);
const mp4SizeZero = buildMp4MoovFirstSizeZeroMdat(['vide', 'soun']);
const audioOnlyMp4 = buildMp4MoovAtEnd(['soun']);

fs.mkdirSync(path.join(tmpRoot, 'Movies', 'Season 10'), { recursive: true });
fs.mkdirSync(path.join(tmpRoot, 'Movies', 'Season 2'));
fs.mkdirSync(path.join(tmpRoot, '.hidden-dir'));
fs.writeFileSync(path.join(tmpRoot, 'Film 10.mkv'), mkv.file);
fs.writeFileSync(path.join(tmpRoot, 'Film 9.mkv'), mkv.file);
fs.writeFileSync(path.join(tmpRoot, 'Film 9 audio.mkv'), audioOnlyMkv.file);
fs.writeFileSync(path.join(tmpRoot, 'Clip.mp4'), mp4);
fs.writeFileSync(path.join(tmpRoot, 'Clip zero.mp4'), mp4SizeZero);
fs.writeFileSync(path.join(tmpRoot, 'Song.m4v'), audioOnlyMp4);
fs.writeFileSync(path.join(tmpRoot, 'Raw.ts'), Buffer.alloc(188 * 4, 0x47));
fs.writeFileSync(path.join(tmpRoot, 'notes.txt'), 'hello');
fs.writeFileSync(path.join(tmpRoot, 'track.mka'), audioOnlyMkv.file);
fs.writeFileSync(path.join(tmpRoot, '.secret.mkv'), mkv.file);
fs.writeFileSync(path.join(tmpRoot, 'Movies', 'Inner #1 & 50%.mkv'), mkv.file);

const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-laptop-outside-'));
fs.writeFileSync(path.join(outsideDir, 'Escaped.mkv'), mkv.file);
let junctionCreated = false;
try {
    fs.symlinkSync(outsideDir, path.join(tmpRoot, 'Linked'), 'junction');
    junctionCreated = true;
} catch (_) {
    junctionCreated = false;
}

let server;
let baseUrl;
const logs = [];
const errors = [];

test.before(async () => {
    const app = express();
    app.use(express.json());
    registerLaptopLibrary(app, {
        root: tmpRoot,
        log: (line) => logs.push(line),
        reportError: (label, err) => errors.push([label, err])
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
});

function fileUrl(relativePath, query = '') {
    return `${baseUrl}/library/file/${relativePath.split('/').map(encodeURIComponent).join('/')}${query}`;
}

async function getBytes(url, headers = {}, method = 'GET') {
    const response = await fetch(url, { headers, method });
    const body = method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await response.arrayBuffer());
    return { response, body };
}

function rawGet(rawPath) {
    return new Promise((resolve, reject) => {
        const { port } = server.address();
        const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.end();
    });
}

// ------------------------------------------------------------ tests

test('listing: folders first, natural sort, audio-only and hidden entries omitted', async () => {
    const response = await fetch(`${baseUrl}/library/list?path=`);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('access-control-allow-origin'), '*');
    assert.strictEqual(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.strictEqual(body.path, '/');
    const names = body.entries.map((entry) => entry.name);
    assert.deepStrictEqual(
        names,
        ['Movies', 'Clip zero.mp4', 'Clip.mp4', 'Film 9.mkv', 'Film 10.mkv', 'Raw.ts']
    );
    assert.deepStrictEqual(body.entries[0], { name: 'Movies', isDir: true });
    const film = body.entries.find((entry) => entry.name === 'Film 9.mkv');
    assert.deepStrictEqual(film, { name: 'Film 9.mkv', isDir: false, size: mkv.file.length });
});

test('listing: subfolder paths, natural sort of folders, and errors', async () => {
    const sub = await (await fetch(`${baseUrl}/library/list?path=${encodeURIComponent('/Movies/')}`)).json();
    assert.strictEqual(sub.path, '/Movies');
    assert.deepStrictEqual(sub.entries.map((entry) => entry.name), ['Season 2', 'Season 10', 'Inner #1 & 50%.mkv']);

    for (const bad of ['..', 'Movies/../..', '../outside', 'C:/Windows', 'C:\\Windows', '\\\\server\\share', '.hidden-dir', 'Movies/%00']) {
        const response = await fetch(`${baseUrl}/library/list?path=${encodeURIComponent(bad)}`);
        assert.ok(response.status >= 400 && response.status < 500, `${bad} -> ${response.status}`);
        assert.strictEqual(typeof (await response.json()).error, 'string');
        assert.strictEqual(response.headers.get('access-control-allow-origin'), '*');
    }
    assert.strictEqual((await fetch(`${baseUrl}/library/list?path=Nope`)).status, 404);
    assert.strictEqual((await fetch(`${baseUrl}/library/list?path=Raw.ts`)).status, 404);
    if (junctionCreated) {
        assert.strictEqual((await fetch(`${baseUrl}/library/list?path=Linked`)).status, 404);
    }
});

test('file route rejects traversal, hidden files, junctions and non-video files', async () => {
    const rawPaths = [
        '/library/file/..%2F..%2Fetc',
        '/library/file/%2E%2E/x.mkv',
        '/library/file/Movies/..%5C..%5Cx.mkv',
        '/library/file/C%3A%5CWindows%5Cwin.ini',
        '/library/file/.secret.mkv',
        '/library/file/Film%209.mkv%00',
        '/library/file/notes.txt',
        '/library/file/track.mka',
        '/library/file/Missing.mkv',
        '/library/file/%E0%A4%A'
    ];
    if (junctionCreated) rawPaths.push('/library/file/Linked/Escaped.mkv');
    // Raw http requests: fetch() would normalise %2E%2E segments client-side.
    for (const raw of rawPaths) {
        const { status, body } = await rawGet(raw);
        assert.ok(status === 400 || status === 404, `${raw} -> ${status}`);
        assert.strictEqual(typeof JSON.parse(body).error, 'string', raw);
    }
    assert.strictEqual((await fetch(fileUrl('Film 9.mkv', '?audio=loud'))).status, 400);
});

test('MKV void mode: audio TrackEntries, audio blocks and the Tracks CRC become EBML Void', async () => {
    const { response, body } = await getBytes(fileUrl('Film 9.mkv', '?audio=void'));
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('x-ckast-audio'), 'hidden');
    assert.strictEqual(response.headers.get('content-type'), 'video/x-matroska');
    assert.strictEqual(response.headers.get('accept-ranges'), 'bytes');
    assert.strictEqual(Number(response.headers.get('content-length')), mkv.file.length);
    assert.strictEqual(body.length, mkv.file.length);

    const videoOffset = mkv.file.indexOf(mkv.entries[0]);
    const audioOffsets = [mkv.file.indexOf(mkv.entries[1]), mkv.file.indexOf(mkv.entries[2])];
    const crcOffset = mkv.file.indexOf(mkv.tracksElement) + 4 + 8;
    assert.strictEqual(mkv.file[crcOffset], 0xBF);

    // SimpleBlocks of tracks 2 and 3 (ID, 8-byte size 7, track VINT 0x82 / 0x83).
    const blockOffset = (track) => mkv.file.indexOf(Buffer.concat([Buffer.from([0xA3]), sizeBytes(7), Buffer.from([0x80 | track])]));
    const audioBlocks = [blockOffset(2), blockOffset(3)];
    assert.ok(audioBlocks.every((offset) => offset > 0));

    const expected = Buffer.from(mkv.file);
    for (const offset of [...audioOffsets, crcOffset, ...audioBlocks]) expected[offset] = 0xEC;
    assert.ok(body.equals(expected));
    assert.strictEqual(body[videoOffset], 0xAE);
    assert.strictEqual(body[blockOffset(1)], 0xA3);

    const probed = await probeMediaFile(path.join(tmpRoot, 'Film 9.mkv'));
    assert.deepStrictEqual(probed.tracks.map((track) => track.entryOffset), [videoOffset, ...audioOffsets]);
    assert.strictEqual(probed.tracksCrcOffset, crcOffset);
});

test('MKV codec mode overwrites audio CodecIDs with X; keep mode returns original bytes', async () => {
    const codec = await getBytes(fileUrl('Film 9.mkv', '?audio=codec'));
    assert.strictEqual(codec.response.headers.get('x-ckast-audio'), 'hidden');
    const expected = Buffer.from(mkv.file);
    const aac = mkv.file.indexOf('A_AAC', 0, 'latin1');
    const ac3 = mkv.file.indexOf('A_AC3', 0, 'latin1');
    expected.write('XXXXX', aac, 'latin1');
    expected.write('XXXXX', ac3, 'latin1');
    expected[mkv.file.indexOf(mkv.tracksElement) + 12] = 0xEC;
    assert.ok(codec.body.equals(expected));
    assert.ok(codec.body.includes('V_MPEG4/ISO/AVC'));

    const keep = await getBytes(fileUrl('Film 9.mkv', '?audio=keep'));
    assert.strictEqual(keep.response.headers.get('x-ckast-audio'), 'unchanged');
    assert.ok(keep.body.equals(mkv.file));
});

test('MKV type mode turns audio TrackType 2 into 0x20 and keeps the entries', async () => {
    const { response, body } = await getBytes(fileUrl('Film 9.mkv', '?audio=type'));
    assert.strictEqual(response.headers.get('x-ckast-audio'), 'hidden');
    const expected = Buffer.from(mkv.file);
    for (const entry of mkv.entries.slice(1)) {
        const typeValue = mkv.file.indexOf(Buffer.from([0x83, 0x81, 0x02]), mkv.file.indexOf(entry)) + 2;
        expected[typeValue] = 0x20;
    }
    expected[mkv.file.indexOf(mkv.tracksElement) + 12] = 0xEC;
    assert.ok(body.equals(expected));
});

test('default audio mode is void (the full strip)', async () => {
    assert.strictEqual(DEFAULT_AUDIO_MODE, 'void');
    const plain = await getBytes(fileUrl('Film 9.mkv'));
    const voided = await getBytes(fileUrl('Film 9.mkv', '?audio=void'));
    assert.strictEqual(plain.response.headers.get('x-ckast-audio'), 'hidden');
    assert.ok(plain.body.equals(voided.body));
});

test('Range requests: partial, overlapping a patch, open-ended, suffix, 416 and HEAD', async () => {
    const audioOffset = mkv.file.indexOf(mkv.entries[1]);
    const full = (await getBytes(fileUrl('Film 9.mkv', '?audio=void'))).body;

    const slice = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: `bytes=${audioOffset - 3}-${audioOffset + 3}` });
    assert.strictEqual(slice.response.status, 206);
    assert.strictEqual(slice.response.headers.get('content-range'), `bytes ${audioOffset - 3}-${audioOffset + 3}/${mkv.file.length}`);
    assert.strictEqual(slice.response.headers.get('content-length'), '7');
    assert.ok(slice.body.equals(full.subarray(audioOffset - 3, audioOffset + 4)));
    assert.strictEqual(slice.body[3], 0xEC);

    const exact = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: `bytes=${audioOffset}-${audioOffset}` });
    assert.deepStrictEqual([...exact.body], [0xEC]);

    const open = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: 'bytes=100-' });
    assert.strictEqual(open.response.status, 206);
    assert.ok(open.body.equals(full.subarray(100)));

    const suffix = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: 'bytes=-10' });
    assert.strictEqual(suffix.response.status, 206);
    assert.strictEqual(suffix.response.headers.get('content-range'), `bytes ${mkv.file.length - 10}-${mkv.file.length - 1}/${mkv.file.length}`);
    assert.ok(suffix.body.equals(mkv.file.subarray(-10)));

    const bigSuffix = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: `bytes=-${mkv.file.length * 2}` });
    assert.strictEqual(bigSuffix.response.status, 206);
    assert.ok(bigSuffix.body.equals(full));

    const clipped = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: `bytes=0-${mkv.file.length + 1000}` });
    assert.strictEqual(clipped.response.status, 206);
    assert.strictEqual(clipped.body.length, mkv.file.length);

    const unsatisfiable = await fetch(fileUrl('Film 9.mkv', '?audio=void'), { headers: { Range: `bytes=${mkv.file.length}-` } });
    assert.strictEqual(unsatisfiable.status, 416);
    assert.strictEqual(unsatisfiable.headers.get('content-range'), `bytes */${mkv.file.length}`);
    await unsatisfiable.arrayBuffer();

    const head = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), {}, 'HEAD');
    assert.strictEqual(head.response.status, 200);
    assert.strictEqual(head.response.headers.get('content-length'), String(mkv.file.length));
    assert.strictEqual(head.response.headers.get('x-ckast-audio'), 'hidden');
    assert.strictEqual(head.response.headers.get('cache-control'), 'no-store');

    const headRange = await getBytes(fileUrl('Film 9.mkv', '?audio=void'), { Range: 'bytes=0-99' }, 'HEAD');
    assert.strictEqual(headRange.response.status, 206);
    assert.strictEqual(headRange.response.headers.get('content-length'), '100');
});

test('parseRangeHeader edge cases', () => {
    assert.strictEqual(parseRangeHeader(undefined, 100), null);
    assert.strictEqual(parseRangeHeader('bytes=0-1,5-6', 100), null);
    assert.strictEqual(parseRangeHeader('items=0-1', 100), null);
    assert.strictEqual(parseRangeHeader('bytes=5-1', 100), null);
    assert.deepStrictEqual(parseRangeHeader('bytes=-0', 100), { unsatisfiable: true });
    assert.deepStrictEqual(parseRangeHeader('bytes=0-', 0), { unsatisfiable: true });
    assert.deepStrictEqual(parseRangeHeader('bytes=90-200', 100), { start: 90, end: 99 });
    assert.deepStrictEqual(parseRangeHeader('bytes=-30', 100), { start: 70, end: 99 });
});

test('MP4 with moov at the end and a 64-bit mdat: void turns the sound trak into free', async () => {
    const [videoTrak, audioTrak] = trakOffsets(mp4);
    const { response, body } = await getBytes(fileUrl('Clip.mp4'));
    assert.strictEqual(response.headers.get('content-type'), 'video/mp4');
    assert.strictEqual(response.headers.get('x-ckast-audio'), 'hidden');
    assert.strictEqual(body.length, mp4.length);
    assert.strictEqual(body.toString('latin1', videoTrak + 4, videoTrak + 8), 'trak');
    assert.strictEqual(body.toString('latin1', audioTrak + 4, audioTrak + 8), 'free');
    const expected = Buffer.from(mp4);
    expected.write('free', audioTrak + 4, 'latin1');
    assert.ok(body.equals(expected));

    for (const mode of ['codec', 'keep']) {
        const other = await getBytes(fileUrl('Clip.mp4', `?audio=${mode}`));
        assert.strictEqual(other.response.headers.get('x-ckast-audio'), 'unchanged');
        assert.ok(other.body.equals(mp4));
    }

    const tail = await getBytes(fileUrl('Clip.mp4'), { Range: `bytes=${audioTrak}-` });
    assert.strictEqual(tail.body.toString('latin1', 4, 8), 'free');
});

test('MP4 with moov first and a size-0 mdat is parsed and patched', async () => {
    const [, audioTrak] = trakOffsets(mp4SizeZero);
    const { body } = await getBytes(fileUrl('Clip zero.mp4'));
    const expected = Buffer.from(mp4SizeZero);
    expected.write('free', audioTrak + 4, 'latin1');
    assert.ok(body.equals(expected));
});

test('other containers are served unchanged', async () => {
    const { response, body } = await getBytes(fileUrl('Raw.ts'));
    assert.strictEqual(response.headers.get('content-type'), 'video/mp2t');
    assert.strictEqual(response.headers.get('x-ckast-audio'), 'unchanged');
    assert.ok(body.equals(fs.readFileSync(path.join(tmpRoot, 'Raw.ts'))));
});

test('URL-encoded nested names are served and logged once per stream', async () => {
    const before = logs.length;
    const { response, body } = await getBytes(fileUrl('Movies/Inner #1 & 50%.mkv'), { Range: 'bytes=0-' });
    assert.strictEqual(response.status, 206);
    assert.strictEqual(body.length, mkv.file.length);
    const newLogs = logs.slice(before);
    assert.strictEqual(newLogs.length, 1);
    assert.match(newLogs[0], /Movies\/Inner #1 & 50%\.mkv from byte 0/);
});

test('a client abort mid-stream does not report an error', async () => {
    const big = path.join(tmpRoot, 'Big.mkv');
    fs.writeFileSync(big, Buffer.concat([mkv.file, Buffer.alloc(32 * 1024 * 1024)]));
    const errorCount = errors.length;
    await new Promise((resolve, reject) => {
        const req = http.get(fileUrl('Big.mkv'), (res) => {
            res.once('data', () => {
                req.destroy();
                setTimeout(resolve, 200);
            });
        });
        req.on('error', () => {});
        req.setTimeout(5000, () => reject(new Error('timeout')));
    });
    assert.strictEqual(errors.length, errorCount);
    fs.rmSync(big, { force: true });
});

test('buildAudioPatches leaves fragmented MP4 alone', () => {
    const info = { container: 'mp4', fragmented: true, traks: [{ offset: 10, handler: 'soun' }] };
    assert.deepStrictEqual(buildAudioPatches(info, 'void'), []);
});

// ------------------------------------------------------------ ffmpeg end-to-end

function hasTool(name) {
    try {
        return spawnSync(name, ['-version'], { stdio: 'ignore' }).status === 0;
    } catch (_) {
        return false;
    }
}

const HAS_FFMPEG = hasTool('ffmpeg') && hasTool('ffprobe');

// Async on purpose: the server under test runs in this process, so a
// spawnSync against its URL would deadlock.
function run(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { windowsHide: true });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => child.kill(), 60000);
        child.on('error', reject);
        child.on('close', (status) => {
            clearTimeout(timer);
            resolve({ status, stdout, stderr });
        });
    });
}

async function countVideoPackets(url) {
    const result = await run('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', url]);
    const value = Number.parseInt(result.stdout.trim(), 10);
    return Number.isFinite(value) ? value : 0;
}

async function ffprobeStreams(url) {
    const result = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', url]);
    assert.strictEqual(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).streams;
}

test('ffmpeg/ffprobe see no audio in served MKV and MP4 files', { skip: !HAS_FFMPEG && 'ffmpeg/ffprobe not found', timeout: 120000 }, async () => {
    const dir = path.join(tmpRoot, 'ffmpeg');
    fs.mkdirSync(dir, { recursive: true });
    const common = ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=160x120:rate=25',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4',
        '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest'];
    for (const name of ['gen.mkv', 'gen.mp4']) {
        const result = await run('ffmpeg', [...common, path.join(dir, name)]);
        assert.strictEqual(result.status, 0, result.stderr);

        const original = (await ffprobeStreams(path.join(dir, name))).map((s) => s.codec_type).sort();
        assert.deepStrictEqual(original, ['audio', 'audio', 'video']);

        const voided = (await ffprobeStreams(fileUrl(`ffmpeg/${name}`))).map((s) => s.codec_type);
        assert.deepStrictEqual(voided, ['video'], `${name} void`);

        const kept = (await ffprobeStreams(fileUrl(`ffmpeg/${name}`, '?audio=keep'))).map((s) => s.codec_type).sort();
        assert.deepStrictEqual(kept, ['audio', 'audio', 'video']);

        const expectedPackets = await countVideoPackets(path.join(dir, name));
        assert.ok(expectedPackets > 0);
        const modes = name.endsWith('.mkv') ? ['type', 'codec', 'void'] : ['void'];
        for (const mode of modes) {
            const url = fileUrl(`ffmpeg/${name}`, `?audio=${mode}`);
            const streams = (await ffprobeStreams(url)).map((s) => s.codec_type);
            assert.deepStrictEqual(streams, ['video'], `${name} ${mode} streams`);
            assert.strictEqual(await countVideoPackets(url), expectedPackets, `${name} ${mode} video packets`);
        }
        // Every video packet comes through byte-identical.
        assert.strictEqual(await videoPacketHashes(fileUrl(`ffmpeg/${name}`)), await videoPacketHashes(path.join(dir, name)), `${name} packet hashes`);
    }
});

async function videoPacketHashes(input) {
    const result = await run('ffmpeg', ['-v', 'error', '-i', input, '-map', '0:v', '-c', 'copy', '-f', 'framemd5', '-']);
    assert.strictEqual(result.status, 0, result.stderr);
    // Size and hash only: without the audio track ffmpeg's start time (and so
    // every timestamp) can shift by a constant.
    return result.stdout.split(/\r?\n/)
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => line.split(',').slice(-2).map((field) => field.trim()).join(' '))
        .join('\n');
}

// ------------------------------------------------------------ real library (read-only)

const REAL_ROOT = 'D:\\ckast_d';
const RE26 = path.join(REAL_ROOT, 'RE26.mkv');
const FIRST_MAN = path.join(REAL_ROOT, 'First.Man.2018.UHD.BluRay.2160p.TrueHD.Atmos.7.1.DV.HEVC.REMUX-FraMeSToR.mkv');

test('real library files parse read-only (RE26 has video, First.Man is audio-only)', { skip: !(fs.existsSync(RE26) && fs.existsSync(FIRST_MAN)) && 'D:\\ckast_d files not present' }, async (t) => {
    const re26 = await probeMediaFile(RE26);
    assert.strictEqual(re26.container, 'matroska');
    assert.strictEqual(re26.hasVideo, true);
    const audio = re26.tracks.filter((track) => track.type === 2);
    assert.ok(audio.length > 0);
    t.diagnostic(`RE26 audio TrackEntry offsets: ${audio.map((track) => `${track.entryOffset} (#${track.number} ${track.codecId})`).join(', ')}; parsed in ${re26.parseMs.toFixed(1)} ms`);

    const firstMan = await probeMediaFile(FIRST_MAN);
    assert.strictEqual(firstMan.hasVideo, false);
    t.diagnostic(`First.Man hasVideo=${firstMan.hasVideo}; parsed in ${firstMan.parseMs.toFixed(1)} ms`);
});
