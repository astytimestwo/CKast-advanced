const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { probeMedia } = require('./mediaProbe');

const MOVIE_EXTENSIONS = new Set([
    '.mkv', '.mp4', '.m4v', '.mov', '.avi', '.webm',
    '.wmv', '.mpg', '.mpeg', '.ts', '.m2ts'
]);
const SUBTITLE_EXTENSIONS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const POSTER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

function normalizeForComparison(filePath) {
    return path.resolve(filePath).replace(/[\\/]+$/, '').toLowerCase();
}

function isInsideRoot(root, target) {
    const normalizedRoot = normalizeForComparison(root);
    const normalizedTarget = normalizeForComparison(target);
    return normalizedTarget === normalizedRoot ||
        normalizedTarget.startsWith(normalizedRoot + path.sep.toLowerCase());
}

function movieId(filePath) {
    return crypto.createHash('sha256')
        .update(normalizeForComparison(filePath))
        .digest('hex')
        .slice(0, 24);
}

function subtitleLanguage(movieStem, subtitleStem) {
    const suffix = subtitleStem.slice(movieStem.length).replace(/^[._-]+/, '');
    return suffix || 'und';
}

function matchExternalSubtitles(moviePath, subtitlePaths) {
    const movieDirectory = path.dirname(moviePath);
    const movieStem = path.basename(moviePath, path.extname(moviePath));
    const normalizedStem = movieStem.toLowerCase();

    return subtitlePaths
        .filter((subtitlePath) => {
            if (normalizeForComparison(path.dirname(subtitlePath)) !== normalizeForComparison(movieDirectory)) {
                return false;
            }
            const subtitleStem = path.basename(subtitlePath, path.extname(subtitlePath)).toLowerCase();
            return subtitleStem === normalizedStem ||
                subtitleStem.startsWith(normalizedStem + '.') ||
                subtitleStem.startsWith(normalizedStem + '-') ||
                subtitleStem.startsWith(normalizedStem + '_');
        })
        .sort((left, right) => {
            const leftStem = path.basename(left, path.extname(left)).toLowerCase();
            const rightStem = path.basename(right, path.extname(right)).toLowerCase();
            if (leftStem === normalizedStem && rightStem !== normalizedStem) return -1;
            if (rightStem === normalizedStem && leftStem !== normalizedStem) return 1;
            return left.localeCompare(right);
        })
        .map((filePath) => ({
            filePath,
            fileName: path.basename(filePath),
            language: subtitleLanguage(
                movieStem,
                path.basename(filePath, path.extname(filePath))
            )
        }));
}

function collectFiles(root) {
    const files = [];
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            if (entry.name.startsWith('.')) continue;
            const target = path.join(directory, entry.name);
            if (entry.isSymbolicLink()) continue;
            if (entry.isDirectory()) {
                visit(target);
            } else if (entry.isFile()) {
                files.push(target);
            }
        }
    };
    visit(root);
    return files;
}

function findPoster(moviePath, allFiles) {
    const stemPath = path.join(
        path.dirname(moviePath),
        path.basename(moviePath, path.extname(moviePath))
    );
    const lookup = new Map(allFiles.map((filePath) => [normalizeForComparison(filePath), filePath]));
    for (const extension of POSTER_EXTENSIONS) {
        const poster = lookup.get(normalizeForComparison(stemPath + extension));
        if (poster) return poster;
    }
    return null;
}

class LibraryService extends EventEmitter {
    constructor(options = {}) {
        super();
        this.root = path.resolve(options.root);
        this.metadataLoader = options.metadataLoader || probeMedia;
        this.previewGenerator = options.previewGenerator || (async () => null);
        this.items = [];
        this.revision = 0;
        this.scanning = false;
        this.error = null;
        this.watcher = null;
        this.watchTimer = null;
    }

    setRoot(root) {
        this.stopWatching();
        this.root = path.resolve(root);
        this.items = [];
        this.revision += 1;
    }

    getSnapshot() {
        return {
            root: this.root,
            revision: this.revision,
            scanning: this.scanning,
            error: this.error,
            items: this.items.map((item) => ({ ...item }))
        };
    }

    getItem(id) {
        return this.items.find((item) => item.id === id) || null;
    }

    async scan() {
        this.scanning = true;
        this.error = null;
        try {
            if (!fs.existsSync(this.root)) {
                this.items = [];
                this.error = `Library folder does not exist: ${this.root}`;
                this.revision += 1;
                return this.getSnapshot();
            }

            const allFiles = collectFiles(this.root);
            const subtitlePaths = allFiles.filter((filePath) =>
                SUBTITLE_EXTENSIONS.has(path.extname(filePath).toLowerCase())
            );
            const moviePaths = allFiles.filter((filePath) =>
                MOVIE_EXTENSIONS.has(path.extname(filePath).toLowerCase())
            );
            const items = [];

            for (const filePath of moviePaths.sort((left, right) => left.localeCompare(right))) {
                const stats = fs.statSync(filePath);
                const media = await this.metadataLoader(filePath);
                const video = media.video && media.video[0] ? media.video[0] : {};
                const posterPath = findPoster(filePath, allFiles);
                const item = {
                    id: movieId(filePath),
                    title: path.basename(filePath, path.extname(filePath)),
                    filePath,
                    relativePath: path.relative(this.root, filePath),
                    size: stats.size,
                    modifiedAt: stats.mtimeMs,
                    duration: Number(media.duration) || 0,
                    width: Number(video.width) || 0,
                    height: Number(video.height) || 0,
                    audioCount: Array.isArray(media.audio) ? media.audio.length : 0,
                    subtitleCount: Array.isArray(media.subtitles) ? media.subtitles.length : 0,
                    externalSubtitles: matchExternalSubtitles(filePath, subtitlePaths),
                    posterPath,
                    previewPath: posterPath,
                    media
                };
                if (!item.previewPath) {
                    item.previewPath = await this.previewGenerator(item);
                }
                items.push(item);
            }

            this.items = items;
            this.revision += 1;
            this.scanning = false;
            this.emit('changed', this.getSnapshot());
            return this.getSnapshot();
        } catch (err) {
            this.items = [];
            this.error = err.message;
            this.revision += 1;
            this.scanning = false;
            this.emit('changed', this.getSnapshot());
            return this.getSnapshot();
        } finally {
            this.scanning = false;
        }
    }

    startWatching() {
        this.stopWatching();
        if (!fs.existsSync(this.root)) return;
        try {
            this.watcher = fs.watch(this.root, { recursive: true }, () => {
                clearTimeout(this.watchTimer);
                this.watchTimer = setTimeout(() => this.scan(), 750);
            });
        } catch (err) {
            this.error = err.message;
        }
    }

    stopWatching() {
        clearTimeout(this.watchTimer);
        this.watchTimer = null;
        if (this.watcher) this.watcher.close();
        this.watcher = null;
    }
}

module.exports = {
    LibraryService,
    MOVIE_EXTENSIONS,
    isInsideRoot,
    matchExternalSubtitles,
    movieId
};
