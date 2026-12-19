const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { probeMedia } = require('./mediaProbe');
const { pathKey } = require('./pathKey');

const MOVIE_EXTENSIONS = new Set([
    '.mkv', '.mp4', '.m4v', '.mov', '.avi', '.webm',
    '.wmv', '.mpg', '.mpeg', '.ts', '.m2ts'
]);
const SUBTITLE_EXTENSIONS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const POSTER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

function normalizeForComparison(filePath) {
    return pathKey(path.resolve(filePath).replace(/[\\/]+$/, ''));
}

function isInsideRoot(root, target) {
    const normalizedRoot = normalizeForComparison(root);
    const normalizedTarget = normalizeForComparison(target);
    return normalizedTarget === normalizedRoot ||
        normalizedTarget.startsWith(normalizedRoot + path.sep);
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

function collectFiles(root, errors = []) {
    const files = [];
    const visit = (directory) => {
        let entries;
        try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
        catch (err) { if (directory === root) throw err; errors.push(directory + ': ' + err.message); return; }
        for (const entry of entries) {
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
    const lookup = new Map(allFiles.map((filePath) => [normalizeForComparison(filePath).toLowerCase(), filePath]));
    for (const extension of POSTER_EXTENSIONS) {
        const poster = lookup.get(normalizeForComparison(stemPath + extension).toLowerCase());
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
        this.scanGeneration = 0;
        this.watcher = null;
        this.watchTimer = null;
    }

    setRoot(root) {
        this.stopWatching();
        this.scanGeneration++;
        this.scanning = false;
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
        const generation = ++this.scanGeneration;
        const root = this.root;
        const current = () => generation === this.scanGeneration;
        this.scanning = true;
        this.error = null;
        const items = [];
        const errors = [];
        try {
            const allFiles = collectFiles(root, errors);
            const subtitles = allFiles.filter(file => SUBTITLE_EXTENSIONS.has(path.extname(file).toLowerCase()));
            const movies = allFiles.filter(file => MOVIE_EXTENSIONS.has(path.extname(file).toLowerCase())).sort();
            for (const filePath of movies) {
                if (!current()) return this.getSnapshot();
                try {
                    const stats = fs.statSync(filePath);
                    const media = await this.metadataLoader(filePath);
                    if (!current()) return this.getSnapshot();
                    const video = media.video && media.video[0] || {};
                    const posterPath = findPoster(filePath, allFiles);
                    const item = {
                        id: movieId(filePath), title: path.basename(filePath, path.extname(filePath)),
                        filePath, relativePath: path.relative(root, filePath), size: stats.size,
                        modifiedAt: stats.mtimeMs, duration: Number(media.duration) || 0,
                        width: Number(video.width) || 0, height: Number(video.height) || 0,
                        audioCount: Array.isArray(media.audio) ? media.audio.length : 0,
                        subtitleCount: Array.isArray(media.subtitles) ? media.subtitles.length : 0,
                        externalSubtitles: matchExternalSubtitles(filePath, subtitles),
                        posterPath, previewPath: posterPath, media
                    };
                    if (!item.previewPath) {
                        try { item.previewPath = await this.previewGenerator(item); }
                        catch (err) { errors.push(path.basename(filePath) + ': preview unavailable: ' + err.message); }
                    }
                    items.push(item);
                } catch (err) { errors.push(path.basename(filePath) + ': ' + err.message); }
            }
        } catch (err) { errors.push('Library folder unavailable: ' + root + ': ' + err.message); }
        if (current()) {
            this.items = items;
            this.error = errors.length ? errors.join('; ') : null;
            this.scanning = false;
            this.revision++;
            this.emit('changed', this.getSnapshot());
        }
        return this.getSnapshot();
    }

    startWatching() {
        this.stopWatching();
        if (!fs.existsSync(this.root)) return;
        try {
            this.watcher = fs.watch(this.root, { recursive: true }, () => {
                clearTimeout(this.watchTimer);
                this.watchTimer = setTimeout(() => this.scan(), 750);
            });
            // An unplugged drive or a deleted folder ends the watch; it must
            // not become an uncaught error in the desktop app.
            this.watcher.on('error', (err) => {
                this.stopWatching();
                this.error = 'Stopped watching the movie folder: ' + err.message;
                this.revision++;
                this.emit('changed', this.getSnapshot());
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
