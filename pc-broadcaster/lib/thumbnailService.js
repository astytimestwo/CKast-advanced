const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function buildThumbnailArgs(inputPath, outputPath, durationSeconds = 0) {
    const duration = Math.max(0, Number(durationSeconds) || 0);
    const seekSeconds = Math.min(300, Math.max(0, duration * 0.1));
    return [
        '-y',
        '-ss', String(Number(seekSeconds.toFixed(3))),
        '-i', inputPath,
        '-frames:v', '1',
        '-vf', 'scale=640:-2',
        '-q:v', '3',
        outputPath
    ];
}

class ThumbnailService {
    constructor(options = {}) {
        this.cacheDir = path.resolve(options.cacheDir);
        this.ffmpegPath = options.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg';
        this.spawnProcess = options.spawnProcess || spawn;
        fs.mkdirSync(this.cacheDir, { recursive: true });
    }

    cachePath(item) {
        const key = [
            path.resolve(item.filePath),
            Number(item.size) || 0,
            Number(item.modifiedAt) || 0
        ].join('|');
        const hash = crypto.createHash('sha256').update(key).digest('hex');
        return path.join(this.cacheDir, hash + '.jpg');
    }

    async generate(item) {
        const outputPath = this.cachePath(item);
        if (fs.existsSync(outputPath)) return outputPath;
        const temporaryPath = outputPath + '.tmp.jpg';
        const args = buildThumbnailArgs(item.filePath, temporaryPath, item.duration);

        await new Promise((resolve, reject) => {
            const proc = this.spawnProcess(this.ffmpegPath, args, {
                windowsHide: true,
                stdio: ['ignore', 'ignore', 'pipe']
            });
            let stderr = '';
            if (proc.stderr) {
                proc.stderr.on('data', (chunk) => {
                    stderr += chunk.toString();
                });
            }
            proc.once('error', (err) => reject(new Error('Could not start FFmpeg: ' + err.message)));
            proc.once('close', (code) => {
                if (code === 0 && fs.existsSync(temporaryPath)) {
                    fs.renameSync(temporaryPath, outputPath);
                    resolve();
                    return;
                }
                try {
                    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
                } catch (_err) { }
                reject(new Error('Thumbnail generation failed: ' + (stderr.trim() || 'exit code ' + code)));
            });
        });

        return outputPath;
    }
}

module.exports = {
    ThumbnailService,
    buildThumbnailArgs
};
