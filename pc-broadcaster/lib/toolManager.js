const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const https = require('https');
const path = require('path');
const extractZip = require('extract-zip');

function sha256(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

function verifySha256(filePath, expectedHash) {
    if (!/^[a-f0-9]{64}$/i.test(expectedHash || '')) return false;
    return sha256(filePath).toLowerCase() === expectedHash.toLowerCase();
}

const DEFAULT_TOOL_MANIFEST = {
    schemaVersion: 1,
    platform: 'win32-x64',
    mpv: {
        version: '0.41.0',
        url: 'https://github.com/mpv-player/mpv/releases/download/v0.41.0/mpv-v0.41.0-x86_64-pc-windows-msvc.zip',
        sha256: '4e197f729f5071c6772f35fffd96e0f36e3e8a044bd9479b136bb09b7c6a80ff',
        binaries: ['mpv.exe']
    },
    ffmpeg: {
        version: '8.0.1',
        url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.0.1-essentials_build.zip',
        sha256: 'e2aaeaa0fdbc397d4794828086424d4aaa2102cef1fb6874f6ffd29c0b88b673',
        fallbacks: [
            {
                provider: 'BtbN GitHub',
                url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-07-18-13-13/ffmpeg-n8.1.2-22-g94138f6973-win64-gpl-8.1.zip',
                sha256: '764716fa5cff555431791945f15db61c0aa85cc61023bfe36668f32f2b256b62'
            }
        ],
        binaries: ['ffmpeg.exe', 'ffprobe.exe']
    }
};

function trustedSources(entry) {
    return [
        {
            provider: entry.provider || new URL(entry.url).hostname,
            url: entry.url,
            sha256: entry.sha256
        },
        ...(Array.isArray(entry.fallbacks) ? entry.fallbacks : [])
    ];
}

function findFile(root, fileName) {
    const pending = [root];
    while (pending.length > 0) {
        const directory = pending.pop();
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const target = path.join(directory, entry.name);
            if (entry.isDirectory()) pending.push(target);
            else if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) {
                return target;
            }
        }
    }
    return null;
}

function downloadFile(url, destination, onProgress, redirects = 0) {
    if (redirects > 5) return Promise.reject(new Error('Too many download redirects'));
    return new Promise((resolve, reject) => {
        const request = https.get(url, {
            headers: { 'User-Agent': 'CKast/1.0' }
        }, (response) => {
            if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
                response.resume();
                downloadFile(
                    new URL(response.headers.location, url).toString(),
                    destination,
                    onProgress,
                    redirects + 1
                ).then(resolve, reject);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(new Error('Download failed with HTTP ' + response.statusCode));
                return;
            }

            const totalBytes = Number(response.headers['content-length']) || 0;
            let receivedBytes = 0;
            const output = fs.createWriteStream(destination);
            response.on('data', (chunk) => {
                receivedBytes += chunk.length;
                if (onProgress) onProgress({ receivedBytes, totalBytes });
            });
            response.pipe(output);
            output.once('finish', () => output.close(resolve));
            output.once('error', reject);
            response.once('error', reject);
        });
        request.once('error', reject);
    });
}

class ToolManager extends EventEmitter {
    constructor(options = {}) {
        super();
        this.toolsDir = path.resolve(options.toolsDir);
        this.downloadsDir = path.resolve(options.downloadsDir);
        this.manifest = options.manifest || DEFAULT_TOOL_MANIFEST;
        this.download = options.download || downloadFile;
        this.extract = options.extract || extractZip;
        this.installPromise = null;
        this.state = {
            phase: 'idle',
            tool: null,
            progress: 0,
            error: null
        };
        fs.mkdirSync(this.toolsDir, { recursive: true });
        fs.mkdirSync(this.downloadsDir, { recursive: true });
    }

    getPaths() {
        return {
            mpv: path.join(this.toolsDir, 'mpv', 'mpv.exe'),
            ffmpeg: path.join(this.toolsDir, 'ffmpeg', 'ffmpeg.exe'),
            ffprobe: path.join(this.toolsDir, 'ffmpeg', 'ffprobe.exe')
        };
    }

    getStatus() {
        const paths = this.getPaths();
        const installed = {
            mpv: fs.existsSync(paths.mpv),
            ffmpeg: fs.existsSync(paths.ffmpeg) && fs.existsSync(paths.ffprobe)
        };
        return {
            ...this.state,
            ready: installed.mpv && installed.ffmpeg,
            installed,
            paths
        };
    }

    applyEnvironment() {
        const paths = this.getPaths();
        process.env.MPV_PATH = paths.mpv;
        process.env.FFMPEG_PATH = paths.ffmpeg;
        process.env.FFPROBE_PATH = paths.ffprobe;
        return paths;
    }

    updateState(next) {
        this.state = { ...this.state, ...next };
        this.emit('status', this.getStatus());
    }

    ensureInstalled() {
        if (this.getStatus().ready) {
            this.applyEnvironment();
            return Promise.resolve(this.getStatus());
        }
        if (this.installPromise) return this.installPromise;
        this.installPromise = this.installAll()
            .finally(() => {
                this.installPromise = null;
            });
        return this.installPromise;
    }

    async installAll() {
        this.updateState({ phase: 'preparing', error: null, progress: 0 });
        try {
            for (const name of ['mpv', 'ffmpeg']) {
                if (!this.getStatus().installed[name]) {
                    await this.installTool(name, this.manifest[name]);
                }
            }
            this.applyEnvironment();
            this.updateState({ phase: 'ready', tool: null, progress: 1, error: null });
            return this.getStatus();
        } catch (err) {
            this.updateState({
                phase: 'error',
                tool: null,
                error: err.message,
                progress: 0
            });
            throw err;
        }
    }

    async installTool(name, entry) {
        const archivePath = path.join(this.downloadsDir, name + '-' + entry.version + '.zip');
        const partialPath = archivePath + '.part';
        const stagingDir = path.join(this.toolsDir, '.' + name + '-staging');
        const finalDir = path.join(this.toolsDir, name);
        fs.rmSync(partialPath, { force: true });
        fs.rmSync(stagingDir, { force: true, recursive: true });
        fs.mkdirSync(stagingDir, { recursive: true });

        const sourceErrors = [];
        let downloaded = false;
        for (const source of trustedSources(entry)) {
            fs.rmSync(partialPath, { force: true });
            fs.rmSync(archivePath, { force: true });
            try {
                this.updateState({
                    phase: 'downloading',
                    tool: name,
                    source: source.provider,
                    progress: 0,
                    error: null
                });
                await this.download(source.url, partialPath, ({ receivedBytes, totalBytes }) => {
                    const progress = totalBytes > 0 ? receivedBytes / totalBytes : 0;
                    this.updateState({
                        phase: 'downloading',
                        tool: name,
                        source: source.provider,
                        progress
                    });
                });
                fs.renameSync(partialPath, archivePath);
                this.updateState({
                    phase: 'verifying',
                    tool: name,
                    source: source.provider,
                    progress: 1
                });
                if (!verifySha256(archivePath, source.sha256)) {
                    throw new Error('SHA-256 verification failed');
                }
                downloaded = true;
                break;
            } catch (err) {
                fs.rmSync(partialPath, { force: true });
                fs.rmSync(archivePath, { force: true });
                sourceErrors.push(source.provider + ': ' + err.message);
            }
        }
        if (!downloaded) {
            throw new Error(
                'Could not download ' + name + ' from any trusted source. ' +
                sourceErrors.join(' | ')
            );
        }

        this.updateState({ phase: 'installing', tool: name, source: null, progress: 0 });
        await this.extract(archivePath, { dir: stagingDir });
        const firstBinary = findFile(stagingDir, entry.binaries[0]);
        if (!firstBinary) throw new Error(name + ' archive did not contain ' + entry.binaries[0]);
        const binaryDirectory = path.dirname(firstBinary);
        for (const binary of entry.binaries) {
            if (!findFile(binaryDirectory, binary)) {
                throw new Error(name + ' archive did not contain ' + binary);
            }
        }

        fs.rmSync(finalDir, { force: true, recursive: true });
        fs.mkdirSync(finalDir, { recursive: true });
        fs.cpSync(binaryDirectory, finalDir, { recursive: true });
        fs.rmSync(stagingDir, { force: true, recursive: true });
        fs.rmSync(archivePath, { force: true });
        this.updateState({ phase: 'installed', tool: name, progress: 1 });
    }
}

module.exports = {
    DEFAULT_TOOL_MANIFEST,
    ToolManager,
    downloadFile,
    sha256,
    verifySha256
};
