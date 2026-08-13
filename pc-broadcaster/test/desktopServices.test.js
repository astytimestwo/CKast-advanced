const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { FileVideoStreamer } = require('../lib/fileVideoStreamer');
const { buildSessionSnapshot, restoreSession } = require('../lib/sessionCoordinator');
const { buildLoginItemSettings, mergeSettings } = require('../lib/startupSettings');
const { ThumbnailService, buildThumbnailArgs } = require('../lib/thumbnailService');

test('Windows startup registration targets Squirrel Update.exe', () => {
    const settings = buildLoginItemSettings({
        enabled: true,
        execPath: 'C:\\Users\\viewer\\AppData\\Local\\CKast\\app-1.0.2\\CKast.exe',
        platform: 'win32'
    });

    assert.equal(settings.openAtLogin, true);
    assert.equal(
        settings.path,
        'C:\\Users\\viewer\\AppData\\Local\\CKast\\Update.exe'
    );
    assert.deepEqual(settings.args, ['--processStart', 'CKast.exe']);
});

test('non-Windows startup registration uses the current executable', () => {
    assert.deepEqual(buildLoginItemSettings({
        enabled: false,
        execPath: '/opt/CKast/ckast',
        platform: 'linux'
    }), {
        openAtLogin: false,
        path: '/opt/CKast/ckast'
    });
});

test('settings patches preserve unrelated local preferences', () => {
    assert.deepEqual(mergeSettings({
        schemaVersion: 1,
        libraryRoot: 'D:\\ckast_d',
        launchAtSignIn: false
    }, {
        launchAtSignIn: true
    }), {
        schemaVersion: 1,
        libraryRoot: 'D:\\ckast_d',
        launchAtSignIn: true
    });
});

test('desktop streaming defaults to 22 Mbps', () => {
    const streamer = new FileVideoStreamer();
    assert.equal(streamer.options.bitrateKbps, 22000);
});

test('thumbnail generation seeks into the movie and writes a bounded JPEG', () => {
    const args = buildThumbnailArgs('D:\\ckast_d\\Movie.mkv', 'C:\\cache\\movie.jpg', 120);
    assert.deepEqual(args.slice(0, 4), ['-y', '-ss', '12', '-i']);
    assert.ok(args.includes('scale=640:-2'));
    assert.equal(args.at(-1), 'C:\\cache\\movie.jpg');
});

test('thumbnail cache key changes when a movie changes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-thumb-'));
    const service = new ThumbnailService({ cacheDir: root, ffmpegPath: 'ffmpeg' });
    const first = service.cachePath({
        filePath: 'D:\\ckast_d\\Movie.mkv',
        size: 100,
        modifiedAt: 10
    });
    const second = service.cachePath({
        filePath: 'D:\\ckast_d\\Movie.mkv',
        size: 101,
        modifiedAt: 10
    });
    assert.notEqual(first, second);
    assert.equal(path.extname(first), '.jpg');
});

test('resume snapshot includes exact playback and stream settings', () => {
    const snapshot = buildSessionSnapshot({
        libraryId: 'movie-id',
        filePath: 'D:\\ckast_d\\Movie.mkv',
        status: {
            player: {
                timePos: 345.6,
                duration: 7200,
                volume: 64,
                audioDelay: 0.18,
                selectedAudioTrackId: 3
            },
            streamOptions: {
                bitrateKbps: 22000,
                fitMode: 'contain',
                subtitleStreamIndex: 2,
                externalSubtitlePath: '',
                subtitleDelay: -0.1,
                subtitleScale: 1.2,
                subtitlesEnabled: true
            },
            tvVideo: { playbackAvailable: true }
        }
    });

    assert.equal(snapshot.positionSeconds, 345.6);
    assert.equal(snapshot.volume, 64);
    assert.equal(snapshot.audioTrackId, 3);
    assert.equal(snapshot.tvWasActive, true);
    assert.equal(snapshot.streamOptions.bitrateKbps, 22000);
});

test('resume restores the session in a deterministic order and remains paused', async () => {
    const calls = [];
    const actions = {
        openMedia: async (payload) => calls.push(['open', payload]),
        setStreamOptions: async (payload) => calls.push(['options', payload]),
        setVolume: async (payload) => calls.push(['volume', payload]),
        setAudioTrack: async (payload) => calls.push(['track', payload]),
        setAudioDelay: async (payload) => calls.push(['delay', payload]),
        seek: async (payload) => calls.push(['seek', payload]),
        startTvVideo: async (payload) => calls.push(['tv', payload]),
        pause: async () => calls.push(['pause'])
    };
    const session = {
        filePath: 'D:\\ckast_d\\Movie.mkv',
        positionSeconds: 90,
        volume: 55,
        audioTrackId: 2,
        audioDelaySeconds: 0.25,
        streamOptions: { bitrateKbps: 22000, fitMode: 'cover' },
        tvWasActive: true
    };

    await restoreSession(session, actions);
    assert.deepEqual(calls.map(([name]) => name), [
        'open', 'options', 'volume', 'track', 'delay', 'seek', 'tv', 'pause'
    ]);
    assert.deepEqual(calls[5][1], { time: 90, autoPlay: false });
    assert.equal(calls[6][1].autoPlay, false);
});
