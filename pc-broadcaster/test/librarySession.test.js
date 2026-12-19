const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { createAppPaths } = require('../lib/appPaths');
const {
    LibraryService,
    isInsideRoot,
    matchExternalSubtitles
} = require('../lib/libraryService');
const { SessionStore } = require('../lib/sessionStore');
const { DEFAULT_TOOL_MANIFEST, ToolManager, verifySha256 } = require('../lib/toolManager');

function tempDir(name) {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-' + name + '-'));
}

test('app paths keep settings and runtime files outside the installation', () => {
    const paths = createAppPaths({
        platform: 'win32',
        appData: 'C:\\Users\\Example\\AppData\\Roaming',
        localAppData: 'C:\\Users\\Example\\AppData\\Local'
    });

    assert.equal(paths.libraryRoot, 'D:\\ckast_d');
    assert.equal(paths.settingsDir, path.win32.join(
        'C:\\Users\\Example\\AppData\\Roaming',
        'CKast'
    ));
    assert.equal(paths.runtimeDir, path.win32.join(
        'C:\\Users\\Example\\AppData\\Local',
        'CKast'
    ));
});

test('library recursively finds movies, posters, and language subtitles', async () => {
    const root = tempDir('library');
    const nested = path.join(root, 'Classics');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, 'Roman Holiday.mkv'), 'video');
    fs.writeFileSync(path.join(nested, 'Roman Holiday.en.srt'), 'subtitle');
    fs.writeFileSync(path.join(nested, 'Roman Holiday.fr.ass'), 'subtitle');
    fs.writeFileSync(path.join(nested, 'Roman Holiday.jpg'), 'poster');
    fs.writeFileSync(path.join(nested, 'ignore.txt'), 'ignore');

    const service = new LibraryService({
        root,
        metadataLoader: async () => ({
            duration: 7080,
            video: [{ width: 1920, height: 1080 }],
            audio: [{ index: 1, language: 'eng' }],
            subtitles: []
        }),
        previewGenerator: async () => null
    });
    const result = await service.scan();

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].title, 'Roman Holiday');
    assert.equal(result.items[0].relativePath, path.join('Classics', 'Roman Holiday.mkv'));
    assert.equal(result.items[0].posterPath, path.join(nested, 'Roman Holiday.jpg'));
    assert.deepEqual(
        result.items[0].externalSubtitles.map((item) => item.language),
        ['en', 'fr']
    );
    assert.equal(result.items[0].audioCount, 1);
});

test('library subtitle matching does not attach another movie subtitle', () => {
    const root = path.resolve('ckast_d');
    const movie = path.join(root, 'Movie.mkv');
    const subtitles = [
        path.join(root, 'Movie.srt'),
        path.join(root, 'Movie.en.srt'),
        path.join(root, 'Movie Two.en.srt')
    ];
    assert.deepEqual(
        matchExternalSubtitles(movie, subtitles).map((item) => item.filePath),
        subtitles.slice(0, 2)
    );
    assert.equal(isInsideRoot(root, path.join(root, 'A', 'Movie.mkv')), true);
    assert.equal(isInsideRoot(root, path.resolve('other', 'Movie.mkv')), false);
});

test('session store persists atomically and ignores corrupt JSON', () => {
    const root = tempDir('session');
    const filePath = path.join(root, 'last-session.json');
    const store = new SessionStore(filePath);
    const state = {
        schemaVersion: 1,
        libraryId: 'movie-id',
        filePath: 'D:\\ckast_d\\Movie.mkv',
        positionSeconds: 123.45,
        streamOptions: { bitrateKbps: 22000 }
    };

    store.save(state);
    assert.deepEqual(store.load(), state);
    assert.equal(fs.existsSync(filePath + '.tmp'), false);

    fs.writeFileSync(filePath, '{broken');
    assert.equal(store.load(), null);
});

test('tool downloads are accepted only when SHA-256 matches', () => {
    const root = tempDir('hash');
    const filePath = path.join(root, 'tool.zip');
    fs.writeFileSync(filePath, 'ckast');
    assert.equal(
        verifySha256(filePath, '77178e9b6cd3baadda0492a8f63515e9a3bdb9cde12560e121b33e30c569bc14'),
        true
    );
    assert.equal(verifySha256(filePath, '0'.repeat(64)), false);
    assert.match(DEFAULT_TOOL_MANIFEST.mpv.sha256, /^[a-f0-9]{64}$/);
    assert.match(DEFAULT_TOOL_MANIFEST.ffmpeg.sha256, /^[a-f0-9]{64}$/);
});

test('tool manager reports normalized installed binary paths', () => {
    const root = tempDir('tools');
    fs.mkdirSync(path.join(root, 'mpv'));
    fs.mkdirSync(path.join(root, 'ffmpeg'));
    fs.writeFileSync(path.join(root, 'mpv', 'mpv.exe'), '');
    fs.writeFileSync(path.join(root, 'ffmpeg', 'ffmpeg.exe'), '');
    fs.writeFileSync(path.join(root, 'ffmpeg', 'ffprobe.exe'), '');
    const manager = new ToolManager({
        toolsDir: root,
        downloadsDir: path.join(root, 'downloads')
    });
    const status = manager.getStatus();
    assert.equal(status.ready, true);
    assert.equal(status.paths.mpv, path.join(root, 'mpv', 'mpv.exe'));
    assert.equal(status.paths.ffprobe, path.join(root, 'ffmpeg', 'ffprobe.exe'));
});

test('tool manager falls back to a second checksum-pinned source', async () => {
    const root = tempDir('tool-fallback');
    const toolsDir = path.join(root, 'tools');
    const downloadsDir = path.join(root, 'downloads');
    fs.mkdirSync(path.join(toolsDir, 'mpv'), { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'mpv', 'mpv.exe'), '');
    const attempts = [];
    const manager = new ToolManager({
        toolsDir,
        downloadsDir,
        manifest: {
            mpv: { version: 'test', binaries: ['mpv.exe'] },
            ffmpeg: {
                version: 'test',
                url: 'https://primary.invalid/ffmpeg.zip',
                sha256: '0'.repeat(64),
                fallbacks: [{
                    provider: 'fallback',
                    url: 'https://fallback.invalid/ffmpeg.zip',
                    sha256: '77178e9b6cd3baadda0492a8f63515e9a3bdb9cde12560e121b33e30c569bc14'
                }],
                binaries: ['ffmpeg.exe', 'ffprobe.exe']
            }
        },
        download: async (url, destination) => {
            attempts.push(url);
            if (url.includes('primary')) throw new Error('getaddrinfo ENOTFOUND');
            fs.writeFileSync(destination, 'ckast');
        },
        extract: async (_archive, options) => {
            fs.mkdirSync(path.join(options.dir, 'bin'), { recursive: true });
            fs.writeFileSync(path.join(options.dir, 'bin', 'ffmpeg.exe'), '');
            fs.writeFileSync(path.join(options.dir, 'bin', 'ffprobe.exe'), '');
        }
    });

    const status = await manager.ensureInstalled();
    assert.equal(status.ready, true);
    assert.deepEqual(attempts, [
        'https://primary.invalid/ffmpeg.zip',
        'https://fallback.invalid/ffmpeg.zip'
    ]);
});


test('FFmpeg uses a permanent tagged publisher archive with its pinned digest', () => {
    const entry = DEFAULT_TOOL_MANIFEST.ffmpeg;
    assert.equal(entry.url, 'https://github.com/GyanD/codexffmpeg/releases/download/8.0.1/ffmpeg-8.0.1-essentials_build.zip');
    assert.equal(entry.sha256, 'e2aaeaa0fdbc397d4794828086424d4aaa2102cef1fb6874f6ffd29c0b88b673');
    assert.ok(!(entry.fallbacks || []).some(source => source.url.includes('/autobuild-')));
});

test('a movie folder that disappears ends the watch without an uncaught error', async () => {
    const { LibraryService } = require('../lib/libraryService');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-watch-'));
    const library = new LibraryService({ root, metadataLoader: async () => ({ duration: 1, video: [], audio: [], subtitles: [] }) });
    try {
        library.startWatching();
        assert.ok(library.watcher);
        const changed = new Promise((resolve) => library.once('changed', resolve));
        library.watcher.emit('error', new Error('ENOENT: folder gone'));
        const snapshot = await changed;
        assert.equal(library.watcher, null);
        assert.match(snapshot.error, /Stopped watching the movie folder: ENOENT/);
    } finally {
        library.stopWatching();
        fs.rmSync(root, { recursive: true, force: true });
    }
});
