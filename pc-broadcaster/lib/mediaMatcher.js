const fs = require('node:fs');
const path = require('node:path');
const { MOVIE_EXTENSIONS } = require('./libraryService');
const extensions = new Set([...MOVIE_EXTENSIONS, '.m4a', '.aac', '.mp3', '.flac', '.wav', '.opus']);

// Exact filenames win across the whole library. Ambiguous names must not
// silently play the wrong movie; symlinks cannot escape the configured roots.
function findMatchingMedia(roots, target) {
    if (typeof target !== 'string' || !target) return null;
    const name = path.basename(target.replace(/\\/g, '/')).toLowerCase();
    const stem = path.parse(name).name;
    const exact = [], alternate = [];
    function visit(dir) {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
        for (const entry of entries) {
            if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) visit(file);
            else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
                const lower = entry.name.toLowerCase();
                if (lower === name) exact.push(file);
                else if (path.parse(lower).name === stem) alternate.push(file);
            }
        }
    }
    roots.forEach(visit);
    const matches = [...new Set(exact.length ? exact : alternate)];
    return matches.length === 1 ? matches[0] : null;
}
module.exports = { findMatchingMedia };
