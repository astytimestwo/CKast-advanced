const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
    createLaptopSubtitles, selectEmbeddedTracks, movieIdentity, matchesMovie,
    languageFromTokens, languageFromText, decodeSubtitle
} = require('../lib/laptopSubtitles');
const { findMatchingMedia } = require('../lib/mediaMatcher');

const SRT_EN = '1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nGeneral Kenobi\n';
const SRT_HI = '1\n00:00:01,000 --> 00:00:02,000\nनमस्ते दोस्त\n\n2\n00:00:03,000 --> 00:00:04,000\nकैसे हो\n';
const SRT_RU = '1\n00:00:01,000 --> 00:00:02,000\nПривет\n';

function stream(index, codec, language, title, disposition = {}) {
    const tags = {};
    if (language) tags.language = language;
    if (title) tags.title = title;
    return { index, codec_type: 'subtitle', codec_name: codec, tags, disposition };
}
function tempLibrary(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-subs-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const library = path.join(root, 'library');
    fs.mkdirSync(library);
    return { root, library, cacheDir: path.join(root, 'cache') };
}
function write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }
// Fake ffprobe/ffmpeg: ffprobe answers with `streams`; ffmpeg writes each
// requested output with the text from `texts[streamIndex]`.
function fakeRun(streams, texts = {}) {
    const calls = { ffprobe: 0, ffmpeg: 0 };
    async function run(command, args) {
        if (command === 'ffprobe') { calls.ffprobe++; return { code: 0, stdout: Buffer.from(JSON.stringify({ streams })), stderr: '' }; }
        calls.ffmpeg++;
        await new Promise(resolve => setTimeout(resolve, 20));
        for (let i = 0; i < args.length; i++) {
            if (args[i] !== '-map') continue;
            const index = Number(args[i + 1].split(':')[1]);
            const out = args[i + 6];
            fs.writeFileSync(out, texts[index] || '');
        }
        return { code: 0, stdout: Buffer.alloc(0), stderr: '' };
    }
    return { run, calls };
}
function subtitlesFor(lib, run, extra = {}) {
    return createLaptopSubtitles({
        findLocalMatchingFile: name => findMatchingMedia([lib.library], name),
        mediaRoots: [lib.library], cacheDir: lib.cacheDir, ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe', run, ...extra
    });
}

test('embedded selection keeps English and Hindi text tracks in a fixed order with short labels', () => {
    const probe = { streams: [
        stream(2, 'hdmv_pgs_subtitle', 'eng', 'English PGS'),
        stream(3, 'subrip', 'hin', 'Hindi SDH'),
        stream(4, 'subrip', 'eng', 'Forced', { forced: 1 }),
        stream(5, 'subrip', 'eng', 'British'),
        stream(6, 'subrip', 'eng', 'SDH'),
        stream(7, 'subrip', 'ara'),
        stream(8, 'ass', 'hin'),
        stream(9, 'subrip', 'und', 'English (Commentary)'),
        stream(10, 'subrip', '', 'Hindi'),
        stream(11, 'dvd_subtitle', 'hin'),
        stream(12, 'subrip', 'spa', 'English? no, Latin American'),
        stream(13, 'mov_text', 'en-US', '', { hearing_impaired: 1 })
    ] };
    const picked = selectEmbeddedTracks(probe);
    assert.deepEqual(picked.map(track => [track.streamIndex, track.lang, track.label]), [
        [5, 'eng', 'English · British'],
        [9, 'eng', 'English · Commentary'],
        [6, 'eng', 'English SDH · 1'],
        [13, 'eng', 'English SDH · 2'],
        [4, 'eng', 'English (forced)'],
        [8, 'hin', 'Hindi · 1'],
        [10, 'hin', 'Hindi · 2'],
        [3, 'hin', 'Hindi SDH']
    ]);
    // The RE26 shape: one regular and one SDH English among 41 tracks.
    const re26 = selectEmbeddedTracks({ streams: [stream(5, 'subrip', 'eng', 'British'), stream(6, 'subrip', 'eng', 'SDH'), stream(7, 'subrip', 'ara'), stream(8, 'subrip', 'bul')] });
    assert.deepEqual(re26.map(track => [track.streamIndex, track.label]), [[5, 'English'], [6, 'English SDH']]);
    assert.deepEqual(selectEmbeddedTracks({}), []);
});

test('movie names match their downloaded subtitle files and folders', () => {
    const pulp = movieIdentity('Pulp Fiction (1994) (2160p BluRay x265 10bit HDR Tigole).mkv');
    assert.deepEqual(pulp, { title: ['pulp', 'fiction'], year: '1994' });
    assert.ok(matchesMovie('pulp-fiction-1994_english_3230455-[SubSource]', pulp));
    assert.ok(matchesMovie('Pulp.Fiction.1994.720p.BluRay.x264-SiNNERS.eng.srt', pulp));
    assert.ok(!matchesMovie('Pulp.Fiction.2023.eng.srt', pulp));
    assert.ok(!matchesMovie('Fiction.1994.srt', pulp));
    const movie = movieIdentity('Movie.Name.2019.1080p.mkv');
    assert.deepEqual(movie, { title: ['movie', 'name'], year: '2019' });
    assert.ok(matchesMovie('Movie.Name.2019.eng.srt', movie));
    assert.deepEqual(movieIdentity('Some.Show.1080p.WEB.mkv'), { title: ['some', 'show'], year: null });
    assert.deepEqual(movieIdentity('1917 (2019).mkv'), { title: ['1917'], year: '2019' });
    assert.deepEqual(movieIdentity('RE26.mkv'), { title: ['re26'], year: null });
});

test('subtitle language comes from name tokens, else from the script', () => {
    assert.equal(languageFromTokens(['movie', 'eng']), 'eng');
    assert.equal(languageFromTokens(['movie', 'english', 'sdh']), 'eng');
    assert.equal(languageFromTokens(['movie', 'hindi']), 'hin');
    assert.equal(languageFromTokens(['movie', 'hi']), 'hin');
    assert.equal(languageFromTokens(['movie', 'fre']), 'other');
    assert.equal(languageFromTokens(['movie', 'spanish', 'eng']), 'other');
    assert.equal(languageFromTokens(['movie', '1080p']), null);
    assert.equal(languageFromTokens(['hi', 'nanna'], new Set(['hi', 'nanna'])), null, 'title words are not language tags');
    assert.equal(languageFromText(SRT_EN), 'eng');
    assert.equal(languageFromText(SRT_HI), 'hin');
    assert.equal(languageFromText(SRT_RU), null);
    assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([255, 254]), Buffer.from(SRT_HI, 'utf16le')])), SRT_HI);
    assert.equal(decodeSubtitle(Buffer.from('caf\xe9 -->', 'latin1')), null);
    assert.equal(decodeSubtitle(Buffer.from('caf\xe9 -->', 'latin1'), { legacyFallback: true }), 'café -->');
});

test('sidecars: the Pulp Fiction download folder and files next to the movie, English/Hindi only', async t => {
    const lib = tempLibrary(t);
    write(path.join(lib.library, 'Pulp Fiction (1994) (2160p BluRay x265 10bit HDR Tigole).mkv'), 'x');
    write(path.join(lib.library, 'pulp-fiction-1994_english_3230455-[SubSource]', 'Pulp.Fiction.1994.720p.BluRay.x264-SiNNERS.eng.srt'), SRT_EN);
    write(path.join(lib.library, 'Movie.Name.2019.1080p.mkv'), 'x');
    write(path.join(lib.library, 'Movie.Name.2019.eng.srt'), SRT_EN);
    write(path.join(lib.library, 'Movie.Name.2019.fre.srt'), SRT_EN);
    write(path.join(lib.library, 'Movie.Name.2019.srt'), Buffer.concat([Buffer.from([255, 254]), Buffer.from(SRT_HI, 'utf16le')]));
    write(path.join(lib.library, 'Movie.Name.2019.ru-sub.srt'), SRT_RU);
    write(path.join(lib.library, 'Other.Film.2019.eng.srt'), SRT_EN);
    write(path.join(lib.library, 'Movie.Name.2019.big.eng.srt'), Buffer.alloc(2 * 1024 * 1024 + 1, 65));
    const fake = fakeRun([]);
    const subs = subtitlesFor(lib, fake.run);

    const pulp = await subs.collect('Pulp Fiction (1994) (2160p BluRay x265 10bit HDR Tigole).mkv');
    assert.equal(pulp.length, 1);
    assert.equal(pulp[0].key, 'side:pulp-fiction-1994_english_3230455-[SubSource]/Pulp.Fiction.1994.720p.BluRay.x264-SiNNERS.eng.srt');
    assert.equal(pulp[0].lang, 'eng');
    assert.match(pulp[0].label, /^English · Pulp\.Fiction\.1994/);
    assert.equal(pulp[0].text, SRT_EN);

    const movie = await subs.collect('Movie.Name.2019.1080p.mkv');
    assert.deepEqual(movie.map(track => [track.key, track.lang, track.label]), [
        ['side:Movie.Name.2019.eng.srt', 'eng', 'English · Movie.Name.2019.eng'],
        ['side:Movie.Name.2019.srt', 'hin', 'Hindi · Movie.Name.2019']
    ]);
    assert.equal(movie[1].text, SRT_HI);
    assert.equal(movie[1].name, 'Movie.Name.2019.srt');
    assert.deepEqual(await subs.collect('Missing.Movie.mkv'), []);
});

test('embedded tracks are extracted once, cached on disk, and shared by concurrent requests', async t => {
    const lib = tempLibrary(t);
    write(path.join(lib.library, 'RE26.mkv'), 'video');
    write(path.join(lib.library, 'RE26.hin.srt'), SRT_HI);
    const fake = fakeRun([stream(5, 'subrip', 'eng', 'British'), stream(6, 'subrip', 'eng', 'SDH'), stream(7, 'subrip', 'ara'), stream(9, 'subrip', 'hin', 'Forced', { forced: 1 })], { 5: SRT_EN, 6: SRT_EN.replace('Hello', 'Hi'), 9: '' });
    const subs = subtitlesFor(lib, fake.run);
    const [first, second] = await Promise.all([subs.collect('RE26.mkv'), subs.collect('RE26.mkv')]);
    assert.equal(fake.calls.ffmpeg, 1);
    assert.deepEqual(first, second);
    // Empty extracted tracks are dropped; the sidecar slots in after the embedded English.
    assert.deepEqual(first.map(track => [track.key, track.lang, track.label, track.name]), [
        ['emb:5', 'eng', 'English', 'RE26.5.eng.srt'],
        ['emb:6', 'eng', 'English SDH', 'RE26.6.eng.srt'],
        ['side:RE26.hin.srt', 'hin', 'Hindi · RE26.hin', 'RE26.hin.srt']
    ]);
    const cacheDirs = fs.readdirSync(lib.cacheDir);
    assert.equal(cacheDirs.length, 1);
    assert.match(cacheDirs[0], /^[0-9a-f]{40}$/);
    assert.ok(!fs.readdirSync(path.join(lib.cacheDir, cacheDirs[0])).some(name => name.endsWith('.part')));

    const restarted = subtitlesFor(lib, fake.run);
    assert.deepEqual(await restarted.collect('RE26.mkv'), first);
    assert.equal(fake.calls.ffmpeg, 1, 'a server restart reuses the cache');

    // A changed movie file (new size/mtime) is extracted again.
    fs.writeFileSync(path.join(lib.library, 'RE26.mkv'), 'video, re-downloaded');
    await restarted.collect('RE26.mkv');
    assert.equal(fake.calls.ffmpeg, 2);
});

test('a failed extraction reports the error and still returns sidecars', async t => {
    const lib = tempLibrary(t);
    write(path.join(lib.library, 'Movie.Name.2019.mkv'), 'video');
    write(path.join(lib.library, 'Movie.Name.2019.english.srt'), SRT_EN);
    const errors = [];
    const run = async command => command === 'ffprobe'
        ? { code: 0, stdout: Buffer.from(JSON.stringify({ streams: [stream(2, 'subrip', 'eng')] })), stderr: '' }
        : { code: 1, stdout: Buffer.alloc(0), stderr: 'boom' };
    const subs = subtitlesFor(lib, run, { reportError: (code, err) => errors.push(code + ': ' + err.message) });
    const tracks = await subs.collect('Movie.Name.2019.mkv');
    assert.deepEqual(tracks.map(track => track.key), ['side:Movie.Name.2019.english.srt']);
    assert.match(errors[0], /subtitle_embedded_failed: ffmpeg subtitle extraction failed: boom/);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0 && spawnSync('ffprobe', ['-version'], { windowsHide: true }).status === 0;
test('real ffmpeg extracts English and Hindi tracks from a small MKV', { skip: !hasFfmpeg && 'ffmpeg/ffprobe not installed' }, async t => {
    const lib = tempLibrary(t);
    const files = { eng: SRT_EN, hin: SRT_HI, fre: SRT_EN.replace('Hello there', 'Bonjour') };
    for (const [lang, text] of Object.entries(files)) write(path.join(lib.root, lang + '.srt'), text);
    const movie = path.join(lib.library, 'Tiny.Movie.2020.mkv');
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=32x32:d=5:r=5',
        '-i', path.join(lib.root, 'fre.srt'), '-i', path.join(lib.root, 'eng.srt'), '-i', path.join(lib.root, 'hin.srt'),
        '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-c:v', 'ffv1', '-c:s', 'srt',
        '-metadata:s:s:0', 'language=fre', '-metadata:s:s:1', 'language=eng', '-metadata:s:s:2', 'language=hin', movie], { windowsHide: true });
    assert.equal(made.status, 0, String(made.stderr));
    const subs = createLaptopSubtitles({
        findLocalMatchingFile: name => findMatchingMedia([lib.library], name),
        mediaRoots: [lib.library], cacheDir: lib.cacheDir
    });
    const tracks = await subs.collect('Tiny.Movie.2020.mkv');
    assert.deepEqual(tracks.map(track => [track.key, track.lang, track.label]), [['emb:2', 'eng', 'English'], ['emb:3', 'hin', 'Hindi']]);
    assert.match(tracks[0].text, /Hello there/);
    assert.match(tracks[1].text, /नमस्ते/);
});

test('picture-based subtitle streams are reported with their language, never selected', () => {
    const { pictureSubtitleStreams } = require('../lib/laptopSubtitles');
    const probe = { streams: [
        stream(2, 'hdmv_pgs_subtitle', 'eng', 'English'),
        stream(3, 'dvd_subtitle', 'hin'),
        stream(4, 'subrip', 'eng'),
        stream(5, 'dvb_subtitle', ''),
        { index: 1, codec_type: 'audio', codec_name: 'eac3' }
    ] };
    assert.deepEqual(pictureSubtitleStreams(probe), [
        { index: 2, codec: 'hdmv_pgs_subtitle', lang: 'eng' },
        { index: 3, codec: 'dvd_subtitle', lang: 'hin' },
        { index: 5, codec: 'dvb_subtitle', lang: null }
    ]);
    assert.deepEqual(selectEmbeddedTracks(probe).map(track => track.streamIndex), [4]);
    assert.deepEqual(pictureSubtitleStreams(null), []);
});

test('the desktop app can ask what the last look at a TV movie found', async t => {
    const lib = tempLibrary(t);
    write(path.join(lib.library, 'Remux.2160p.mkv'), 'video');
    const { run } = fakeRun([stream(2, 'hdmv_pgs_subtitle', 'eng'), stream(3, 'hdmv_pgs_subtitle', 'hin')]);
    const subs = subtitlesFor(lib, run);
    assert.equal(subs.findingsFor('Remux.2160p.mkv'), null);
    assert.deepEqual(await subs.collect('Remux.2160p.mkv'), []);
    const found = subs.findingsFor('E:\\USB\\Remux.2160p.mkv');
    assert.equal(found.moviePath, path.join(lib.library, 'Remux.2160p.mkv'));
    assert.deepEqual(found.pictureStreams.map(item => item.lang), ['eng', 'hin']);
    assert.equal(found.textTracks, 0);
    assert.equal(found.sidecars, 0);
    assert.equal(subs.findingsFor(''), null);
});
