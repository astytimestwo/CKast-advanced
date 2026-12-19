const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { LibraryService } = require('../lib/libraryService');
const { findMatchingMedia } = require('../lib/mediaMatcher');
const { buildSessionSnapshot, restoreSession } = require('../lib/sessionCoordinator');

function directory(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-regression-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

test('older library scans cannot overwrite a replacement root', async t => {
    const root = directory(t), next = directory(t);
    fs.writeFileSync(path.join(root, 'old.mkv'), ''); fs.writeFileSync(path.join(next, 'new.mkv'), '');
    let release;
    const service = new LibraryService({ root, metadataLoader: file => file.includes('old.mkv') ? new Promise(resolve => { release = resolve; }) : Promise.resolve({}) });
    const first = service.scan(); service.setRoot(next);
    await service.scan(); release({}); await first;
    assert.equal(service.getSnapshot().items[0].title, 'new');
    assert.equal(service.getSnapshot().scanning, false);
});

test('a bad movie or thumbnail does not erase other library entries', async t => {
    const root = directory(t);
    for (const name of ['bad.mkv', 'good.mkv']) fs.writeFileSync(path.join(root, name), '');
    const service = new LibraryService({ root, metadataLoader: async file => { if (file.endsWith('bad.mkv')) throw Error('broken movie'); return {}; }, previewGenerator: async () => { throw Error('no thumbnail'); } });
    const snapshot = await service.scan();
    assert.equal(snapshot.items.length, 1); assert.equal(snapshot.items[0].title, 'good');
    assert.match(snapshot.error, /broken movie/); assert.match(snapshot.error, /no thumbnail/);
    service.setRoot(path.join(root, 'missing'));
    assert.equal((await service.scan()).scanning, false);
});

test('recursive matching prioritizes exact filenames and rejects ambiguous or nonmedia matches', t => {
    const root = directory(t), nested = path.join(root, 'nested'); fs.mkdirSync(nested);
    fs.writeFileSync(path.join(root, 'movie.srt'), '');
    fs.writeFileSync(path.join(root, 'movie.m4a'), '');
    fs.writeFileSync(path.join(nested, 'Movie.mkv'), '');
    assert.equal(findMatchingMedia([root], 'MOVIE.MKV'), path.join(nested, 'Movie.mkv'));
    fs.writeFileSync(path.join(root, 'Movie.mkv'), '');
    assert.equal(findMatchingMedia([root], 'movie.mkv'), null);
    assert.equal(findMatchingMedia([root], 'missing.mkv'), null);
});

test('resume with no selected audio track never sends track zero', async () => {
    const snapshot = buildSessionSnapshot({ filePath: 'movie.mkv', status: { player: { selectedAudioTrackId: null } } });
    assert.equal(snapshot.audioTrackId, null);
    const tracks = [];
    const noop = async () => {};
    await restoreSession(snapshot, { openMedia: noop, setStreamOptions: noop, setVolume: noop,
        setAudioTrack: value => tracks.push(value), setAudioDelay: noop, seek: noop, pause: noop });
    assert.deepEqual(tracks, []);
});

test('TV pairing preferences survive a new settings instance', () => {
    const store = {};
    const source = fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/settings.js'), 'utf8');
    function load() {
        const ctx = vm.createContext({ localStorage: { getItem: key => store[key], setItem: (key, value) => { store[key] = value; } } });
        vm.runInContext(source, ctx); return ctx.Settings;
    }
    let settings = load(); settings.set('urlDropCode', '1234'); settings.set('pcAudioIp', '192.168.1.2');
    settings = load(); assert.equal(settings.get('urlDropCode'), '1234'); assert.equal(settings.get('pcAudioIp'), '192.168.1.2');
});


test('a missing match is explained as nothing found or several candidates', () => {
    const { explainMissingMatch, findMatchingCandidates } = require('../lib/mediaMatcher');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-explain-'));
    try {
        fs.mkdirSync(path.join(root, 'one'));
        fs.mkdirSync(path.join(root, 'two'));
        fs.writeFileSync(path.join(root, 'one', 'Same.mkv'), '');
        fs.writeFileSync(path.join(root, 'two', 'Same.mkv'), '');
        fs.writeFileSync(path.join(root, 'Solo.mp4'), '');
        assert.deepEqual(explainMissingMatch([root], 'Nothing.mkv'), { reason: 'none', candidates: [] });
        const twin = explainMissingMatch([root], 'same.MKV');
        assert.equal(twin.reason, 'ambiguous');
        assert.equal(twin.candidates.length, 2);
        assert.deepEqual(explainMissingMatch([root], 'Solo.mkv'), { reason: 'found', candidates: [path.join(root, 'Solo.mp4')] });
        assert.deepEqual(findMatchingCandidates([root], ''), { exact: [], alternate: [] });
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
