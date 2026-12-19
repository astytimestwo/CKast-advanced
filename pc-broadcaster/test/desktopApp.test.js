// The desktop app's main process: window security, the IPC surface, the
// ckast:// protocol, and the platform rules (Linux uses system tools and the
// XDG cache folder; launch at sign-in stays off unless turned on).
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const test = require('node:test');
const { once } = require('node:events');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const serverSource = read('server.js');
const mainSource = read('electron/main.js');
const preloadSource = read('electron/preload.js');
const backendSource = read('electron/backend.js');

const { assertTrustedSender, registerDesktopIpc, REQUEST_CHANNELS, PUSH_CHANNELS } = require('../electron/ipcHandlers');
const { CONTENT_SECURITY_POLICY, createAppProtocolHandler, resolveRendererFile, contentTypeFor } = require('../electron/appProtocol');
const { chooseLibraryRoot, createSerialQueue, demoScenario, desktopPathOptions, pickPlayer, probePortOwner, usesManagedTools } = require('../lib/desktopPlatform');
const { checkSystemTools, findOnPath, linuxInstallHint, managedToolsStatus } = require('../lib/systemTools');
const { lanAddresses } = require('../lib/networkAddresses');
const { desktopEntry, quoteExecArgument, setLinuxAutostart, isLinuxAutostartEnabled } = require('../lib/linuxAutostart');
const { publicLibraryItem, findLibraryMovie, averageMbps } = require('../lib/libraryView');
const { createAppPaths } = require('../lib/appPaths');

test('server exposes reusable desktop actions without listening when imported', () => {
    assert.match(serverSource, /const actions = \{/);
    assert.match(serverSource, /if \(require\.main === module\)/);
    assert.match(serverSource, /module\.exports = \{[\s\S]*actions,[\s\S]*startNetworkServer,[\s\S]*shutdown/);
    for (const action of ['getStatus', 'stopPlayer', 'setAudioTrack', 'setAudioDelay', 'nudgeAudioDelay', 'setTvSubtitleDelay', 'setMediaRoot', 'sendTvSubtitle', 'startMirror', 'stopMirror']) {
        assert.match(serverSource, new RegExp('\\b' + action + '\\b'), action);
    }
});

test('the window keeps Electron’s isolation, sandbox and navigation guards, and opens dark', () => {
    const packageJson = JSON.parse(read('package.json'));
    assert.equal(packageJson.main, 'electron/main.js');
    assert.equal(packageJson.devDependencies.electron, '43.1.1');
    assert.match(mainSource, /contextIsolation:\s*true/);
    assert.match(mainSource, /nodeIntegration:\s*false/);
    assert.match(mainSource, /sandbox:\s*true/);
    assert.match(mainSource, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
    assert.match(mainSource, /will-navigate[\s\S]*startsWith\('ckast:\/\/app\/'\)/);
    assert.match(mainSource, /setPermissionRequestHandler\([^)]*\) => callback\(false\)\)/);
    assert.match(mainSource, /background: '#121110'/);
    assert.match(mainSource, /backgroundColor: WINDOW_COLORS\.background/);
    assert.match(mainSource, /nativeTheme\.themeSource = 'dark'/);
});

test('one instance at a time, and closing during a movie asks first', () => {
    assert.match(mainSource, /requestSingleInstanceLock/);
    assert.match(mainSource, /'Stop and Quit', 'Keep Running', 'Cancel'/);
    assert.match(mainSource, /backend\.isPlaybackActive\(\)/);
    assert.match(mainSource, /backend\.stopEverything\(\)/);
});

test('status is only polled while the window is showing', () => {
    assert.match(mainSource, /function windowIsShowing\(\)[\s\S]*isVisible\(\)[\s\S]*!mainWindow\.isMinimized\(\)/);
    assert.match(mainSource, /async function publishStatus\(\) \{\s*if \(publishing \|\| !backend \|\| !windowIsShowing\(\)\) return;/);
});

test('the preload exposes named requests only, all of them allowlisted', () => {
    assert.match(preloadSource, /contextBridge\.exposeInMainWorld\('ckast'/);
    assert.doesNotMatch(preloadSource, /send:\s*ipcRenderer\.send|invoke:\s*ipcRenderer\.invoke|ipcRenderer\.send\(/);
    const used = [...preloadSource.matchAll(/invoke\('([^']+)'/g)].map((match) => match[1]);
    const pushed = [...preloadSource.matchAll(/subscribe\('([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual([...used].sort(), Object.keys(REQUEST_CHANNELS).sort());
    assert.deepEqual([...pushed].sort(), [...PUSH_CHANNELS].sort());
});

test('the old TV-stream panel and resume card have no way in', () => {
    for (const channel of ['tv:start-synced', 'tv:set-options', 'tv:resync', 'tv:stop', 'player:open', 'player:play', 'player:seek', 'resume:get', 'resume:restore']) {
        assert.ok(!(channel in REQUEST_CHANNELS), channel);
        assert.doesNotMatch(preloadSource, new RegExp("'" + channel + "'"));
    }
    // The server code behind them stays.
    assert.match(serverSource, /async function startTvVideo/);
});

test('IPC requests from anything but the app’s own page are refused', async () => {
    const handlers = new Map();
    const services = Object.fromEntries(['getState', 'retryService', 'stopPlayer', 'setAudioTrack', 'setAudioDelay', 'nudgeAudioDelay', 'chooseAndSendSubtitle', 'setSubtitleDelay', 'scanLibrary', 'chooseLibraryRoot', 'openLibraryRoot', 'revealLibraryItem', 'setLaunchAtSignIn', 'checkTools', 'installTools', 'startMirror', 'stopMirror', 'setMirrorLatency', 'copyText']
        .map((name) => [name, async (...args) => ({ name, args })]));
    registerDesktopIpc({ handle: (channel, handler) => handlers.set(channel, handler) }, services);
    assert.deepEqual([...handlers.keys()].sort(), Object.keys(REQUEST_CHANNELS).sort());
    const trusted = { senderFrame: { url: 'ckast://app/index.html#tonight' } };
    assert.deepEqual(await handlers.get('player:nudge-audio-delay')(trusted, { deltaSeconds: -0.01 }), { name: 'nudgeAudioDelay', args: [-0.01] });
    assert.deepEqual(await handlers.get('settings:set-launch-at-sign-in')(trusted, null), { name: 'setLaunchAtSignIn', args: [undefined] });
    await assert.rejects(handlers.get('player:stop')({ senderFrame: { url: 'https://example.com/' } }), /untrusted renderer/);
    assert.throws(() => assertTrustedSender({}), /untrusted renderer/);
});

test('ckast://app serves only the renderer folder, with a strict policy on every response', async () => {
    const root = path.join(__dirname, '../renderer');
    assert.equal(resolveRendererFile(root, '/'), path.join(root, 'index.html'));
    assert.equal(resolveRendererFile(root, '/js/app.mjs'), path.join(root, 'js/app.mjs'));
    assert.equal(resolveRendererFile(root, '/../server.js'), null);
    assert.equal(resolveRendererFile(root, '/%2e%2e/server.js'), null);
    assert.equal(resolveRendererFile(root, '/notes.txt'), null, 'unknown types are not served');
    assert.equal(contentTypeFor('a.mjs'), 'text/javascript; charset=utf-8');
    assert.equal(contentTypeFor('a.woff2'), 'font/woff2');
    assert.match(CONTENT_SECURITY_POLICY, /default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' ckast:/);
    assert.doesNotMatch(CONTENT_SECURITY_POLICY, /unsafe|https?:/);

    const art = path.join(os.tmpdir(), 'ckast-art-' + process.pid + '.jpg');
    fs.writeFileSync(art, Buffer.from([0xff, 0xd8, 0xff]));
    const handler = createAppProtocolHandler({ rendererRoot: root, artworkPath: (id) => (id === 'movie-1' ? art : null) });
    const page = await handler({ url: 'ckast://app/index.html' });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(page.headers.get('content-security-policy'), CONTENT_SECURITY_POLICY);
    // A slash that the URL parser leaves encoded reaches the traversal guard itself.
    assert.equal(new URL('ckast://app/..%2fpackage.json').pathname, '/..%2fpackage.json');
    assert.equal((await handler({ url: 'ckast://app/..%2fpackage.json' })).status, 404);
    assert.equal((await handler({ url: 'ckast://app/%E0%A4%A' })).status, 404);
    assert.equal((await handler({ url: 'ckast://media/%E0%A4%A' })).status, 404);
    assert.equal((await handler({ url: 'ckast://elsewhere/index.html' })).status, 404);
    const poster = await handler({ url: 'ckast://media/movie-1?v=3' });
    assert.equal(poster.status, 200);
    assert.equal(poster.headers.get('content-type'), 'image/jpeg');
    assert.equal((await handler({ url: 'ckast://media/unknown' })).status, 404);
    fs.rmSync(art, { force: true });
});

// ------------------------------------------------------------ platform rules

test('Linux keeps the cache in ~/.cache/CKast, not next to the settings', () => {
    const linux = desktopPathOptions({ platform: 'linux', getPath: () => '/home/sam/.config/ckast-broadcaster', env: {} });
    assert.deepEqual(linux, { platform: 'linux' });
    const before = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
    delete process.env.XDG_CONFIG_HOME;
    delete process.env.XDG_CACHE_HOME;
    try {
        const paths = createAppPaths(linux);
        assert.equal(paths.runtimeDir, path.join(os.homedir(), '.cache', 'CKast'));
        assert.equal(paths.settingsDir, path.join(os.homedir(), '.config', 'CKast'));
    } finally {
        for (const [key, value] of Object.entries(before)) if (value !== undefined) process.env[key] = value;
    }
    const windows = desktopPathOptions({
        platform: 'win32',
        getPath: (name) => (name === 'appData' ? 'C:\\Users\\sam\\AppData\\Roaming' : 'C:\\Users\\sam\\AppData\\Roaming\\CKast'),
        env: { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local' }
    });
    assert.deepEqual(windows, { platform: 'win32', appData: 'C:\\Users\\sam\\AppData\\Roaming', localAppData: 'C:\\Users\\sam\\AppData\\Local' });
});

test('only Windows downloads its own MPV and FFmpeg; Linux leaves MPV_PATH alone', () => {
    assert.equal(usesManagedTools('win32'), true);
    assert.equal(usesManagedTools('linux'), false);
    assert.match(backendSource, /const toolManager = usesManagedTools\(platform\)/);
    assert.match(backendSource, /if \(toolManager\) toolManager\.applyEnvironment\(\);/);
    assert.doesNotMatch(read('electron/main.js'), /applyEnvironment/);
});

test('the movie folder is the app’s choice, then the service’s variables, then the default', () => {
    assert.equal(chooseLibraryRoot({ movieFolder: '/m/chosen' }, { CKAST_MEDIA_DIR: '/m/env' }, '/m/default'), path.resolve('/m/chosen'));
    assert.equal(chooseLibraryRoot({}, { CKAST_MEDIA_DIR: '/m/env', CKAST_LIBRARY_DIR: '/m/lib' }, '/m/default'), path.resolve('/m/env'));
    assert.equal(chooseLibraryRoot({}, { CKAST_LIBRARY_DIR: '/m/lib' }, '/m/default'), path.resolve('/m/lib'));
    assert.equal(chooseLibraryRoot({}, {}, '/m/default'), path.resolve('/m/default'));
    // The old app's libraryRoot only fed its own list; it never moves the folder the TV is matched against.
    assert.equal(chooseLibraryRoot({ libraryRoot: '/old/app/choice' }, {}, '/m/default'), path.resolve('/m/default'));
    assert.match(backendSource, /env\.CKAST_MEDIA_DIR = libraryRoot;[\s\S]*require\('\.\.\/server'\)/);
    assert.match(backendSource, /actions\.setMediaRoot\(folder\);[\s\S]*savePreferences\(\{ movieFolder: folder \}\)/);
});

test('lip-sync changes run one after another, even when sent together', async () => {
    const queue = createSerialQueue();
    let delay = 0;
    const order = [];
    // A nudge reads the confirmed delay, waits for MPV, then writes it back.
    const nudge = (step, wait) => queue(async () => {
        const base = delay;
        await new Promise((resolve) => setTimeout(resolve, wait));
        delay = base + step;
        order.push(step);
        return delay;
    });
    const results = await Promise.all([nudge(10, 30), nudge(10, 5), nudge(-50, 1)]);
    assert.deepEqual(order, [10, 10, -50]);
    assert.deepEqual(results, [10, 20, -30]);
    await assert.rejects(queue(async () => { throw new Error('MPV is not running'); }), /MPV is not running/);
    assert.equal(await queue(async () => 'still running'), 'still running');
});

test('demo mode is chosen by CKAST_DEMO', () => {
    assert.equal(demoScenario(undefined), '');
    assert.equal(demoScenario('0'), '');
    assert.equal(demoScenario('1'), 'tour');
    assert.equal(demoScenario('picture-only'), 'picture-only');
});

test('the window gets the MPV state it shows and nothing more', () => {
    const player = pickPlayer({ loaded: true, paused: false, filePath: '/home/sam/Videos/CKast/Salt.mkv', audioDelay: 0.04, muted: true, audioTracks: [{ id: 1, language: 'eng', selected: true }], selectedAudioTrackId: 1, mpvPath: { command: 'mpv' } });
    assert.equal(player.fileName, 'Salt.mkv');
    assert.equal(player.audioDelay, 0.04);
    assert.equal(player.muted, true);
    assert.equal('filePath' in player, false);
    assert.equal('mpvPath' in player, false);
    assert.equal(pickPlayer({}).paused, true);
});

test('system tools are found on PATH or at their variables, with the install command for the distribution', () => {
    const exists = new Set(['/usr/bin/mpv', '/opt/ff/ffmpeg', '/opt/ff/ffprobe']);
    const isExecutable = (file) => exists.has(file);
    assert.equal(findOnPath('mpv', { env: { PATH: '/usr/local/bin:/usr/bin' }, platform: 'linux', isExecutable }), '/usr/bin/mpv');
    const tools = checkSystemTools({ env: { PATH: '/usr/bin', FFMPEG_PATH: '/opt/ff/ffmpeg' }, platform: 'linux', isExecutable, osRelease: 'ID=ubuntu\nNAME="Ubuntu"\n' });
    assert.deepEqual(tools.items.map((item) => [item.id, item.found, item.path]), [
        ['mpv', true, '/usr/bin/mpv'], ['ffmpeg', true, '/opt/ff/ffmpeg'], ['ffprobe', true, '/opt/ff/ffprobe']
    ]);
    assert.equal(tools.ready, true);
    const missing = checkSystemTools({ env: { PATH: '/nowhere' }, platform: 'linux', isExecutable, osRelease: 'ID=ubuntu\n' });
    assert.deepEqual(missing.missing, ['mpv', 'ffmpeg', 'ffprobe']);
    assert.equal(missing.install.command, 'sudo apt install mpv ffmpeg');
    assert.equal(linuxInstallHint('ID=fedora\nNAME="Fedora Linux"\n').command, 'sudo dnf install mpv ffmpeg');
    assert.equal(linuxInstallHint('ID=endeavouros\nID_LIKE=arch\n').command, 'sudo pacman -S mpv ffmpeg');
    assert.equal(linuxInstallHint('ID=pop\nID_LIKE="ubuntu debian"\n').command, 'sudo apt install mpv ffmpeg');
    const managed = managedToolsStatus({ ready: false, installed: { mpv: true, ffmpeg: false }, paths: { mpv: 'C:\\t\\mpv.exe' }, phase: 'downloading', progress: 0.4 });
    assert.deepEqual(managed.missing, ['ffmpeg', 'ffprobe']);
    assert.equal(managed.managed, true);
    assert.equal(managed.phase, 'downloading');
});

test('the laptop address shown for the TV is a home-network one', () => {
    const list = lanAddresses({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
        tailscale0: [{ address: '100.101.1.2', family: 'IPv4', internal: false }],
        enp3s0: [{ address: '10.0.0.8', family: 'IPv4', internal: false }],
        wlp2s0: [{ address: '192.168.1.23', family: 4, internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
        eth9: [{ address: '169.254.3.3', family: 'IPv4', internal: false }]
    });
    assert.deepEqual(list, [
        { address: '192.168.1.23', interface: 'wlp2s0', primary: true },
        { address: '10.0.0.8', interface: 'enp3s0', primary: false }
    ]);
});

test('launch at sign-in on Linux is an XDG autostart entry that only exists when turned on', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ckast-autostart-'));
    try {
        const env = { XDG_CONFIG_HOME: path.join(home, 'config') };
        assert.equal(isLinuxAutostartEnabled({ env }), false);
        const file = setLinuxAutostart(true, { execPath: '/opt/CKast App/ckast', args: ['/srv/code/ckast $HOME'], env });
        assert.equal(file, path.join(home, 'config', 'autostart', 'ckast.desktop'));
        const entry = fs.readFileSync(file, 'utf8');
        assert.match(entry, /^\[Desktop Entry\]\nType=Application\nName=CKast/);
        assert.match(entry, /\nExec="\/opt\/CKast App\/ckast" "\/srv\/code\/ckast \\\$HOME"\n/);
        assert.equal(isLinuxAutostartEnabled({ env }), true);
        setLinuxAutostart(false, { env });
        setLinuxAutostart(false, { env });
        assert.equal(isLinuxAutostartEnabled({ env }), false);
    } finally {
        fs.rmSync(home, { recursive: true, force: true });
    }
    assert.equal(quoteExecArgument('/usr/bin/electron'), '/usr/bin/electron');
    assert.match(desktopEntry({ execPath: '/a/b', args: ['100%'] }), /Exec=100%%|Exec=\/a\/b "100%%"/);
    // Off by default: the backend applies the saved choice, which defaults to false.
    assert.match(backendSource, /applyLaunchAtSignIn\(!!preferences\.launchAtSignIn\)/);
});

test('library movies carry their bitrate by the TV list’s formula and the Wi-Fi limit', () => {
    const { averageMbps: tvAverage } = require('../lib/laptopLibrary');
    const size = 62.4e6 / 8 * 9960;
    assert.ok(Math.abs(averageMbps(size, 9960) - tvAverage({ durationSec: 9960 }, size)) < 1e-9);
    const item = publicLibraryItem({
        id: 'x', title: 'The.Long.Dunes.2024', filePath: '/m/4K/The.Long.Dunes.2024.mkv', relativePath: '4K/The.Long.Dunes.2024.mkv',
        size, duration: 9960, width: 3840, height: 1606, previewPath: '/cache/x.jpg', modifiedAt: 5,
        media: { video: [{ codec: 'hevc' }], audio: [{ language: 'eng', codec: 'truehd', channels: 8 }],
            subtitles: [{ language: 'eng', codec: 'hdmv_pgs_subtitle', burnInSupport: 'unsupported' }] },
        externalSubtitles: []
    }, { maxMbps: 25, artworkUrl: (movie) => 'ckast://media/' + movie.id });
    assert.equal(item.mbps, 62.4);
    assert.equal(item.overLimit, true);
    assert.equal(item.picture, '4K');
    assert.equal(item.folder, '4K');
    assert.equal(item.artwork, 'ckast://media/x');
    assert.equal(item.subtitles.pictureOnly, true);
    assert.equal(item.audioTracks[0].language, 'English');
    const items = [{ id: 'a', filePath: '/m/A.mkv' }, { id: 'b', filePath: '/m/4K/Movie.Two.mkv' }];
    assert.equal(findLibraryMovie(items, { playerFile: '/m/A.mkv' }).id, 'a');
    assert.equal(findLibraryMovie(items, { tvFile: 'E:\\USB\\movie.two.MKV' }).id, 'b');
    assert.equal(findLibraryMovie(items, { tvFile: 'Movie.Two.mp4' }).id, 'b');
    assert.equal(findLibraryMovie(items, { tvFile: 'Unknown.mkv' }), null);
});

test('a busy port is recognised as another CKast or as some other program', async () => {
    const hello = http.createServer((req, res) => {
        if (req.url === '/ckast/hello') res.end(JSON.stringify({ app: 'ckast', name: 'laptop', port: 8080 }));
        else res.end('nope');
    });
    hello.listen(0, '127.0.0.1');
    await once(hello, 'listening');
    assert.equal(await probePortOwner(hello.address().port), 'ckast');
    hello.close();
    const other = http.createServer((req, res) => res.end('<html>router</html>'));
    other.listen(0, '127.0.0.1');
    await once(other, 'listening');
    assert.equal(await probePortOwner(other.address().port), 'other');
    other.close();
    assert.equal(await probePortOwner(1, { timeoutMs: 300 }), 'other');
});
