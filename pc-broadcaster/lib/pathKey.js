const CASE_INSENSITIVE = new Set(['win32', 'darwin']);

// A path as a lookup key. Windows and macOS treat Movie.mkv and movie.mkv as
// one file; on Linux they are two, so folding case there would mix them up.
function pathKey(filePath, platform = process.platform) {
    return CASE_INSENSITIVE.has(platform) ? filePath.toLowerCase() : filePath;
}

module.exports = { pathKey };
