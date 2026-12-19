const fs = require('node:fs');
const path = require('node:path');
const { MOVIE_EXTENSIONS } = require('./libraryService');
const extensions = new Set([...MOVIE_EXTENSIONS, '.m4a', '.aac', '.mp3', '.flac', '.wav', '.opus']);

// Every file in the roots that could be the TV's movie: same name (exact),
// or same name with another extension (alternate). Symlinks are skipped so
// nothing outside the configured roots is reached.
function findMatchingCandidates(roots, target) {
    if (typeof target !== 'string' || !target) return { exact: [], alternate: [] };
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
    return { exact: [...new Set(exact)], alternate: [...new Set(alternate)] };
}

// Exact filenames win across the whole library. Ambiguous names must not
// silently play the wrong movie; symlinks cannot escape the configured roots.
function findMatchingMedia(roots, target) {
    const { exact, alternate } = findMatchingCandidates(roots, target);
    const matches = exact.length ? exact : alternate;
    return matches.length === 1 ? matches[0] : null;
}

// Why a TV movie has no laptop copy, for the desktop app: nothing with that
// name, or several files that all could be it.
function explainMissingMatch(roots, target) {
    const { exact, alternate } = findMatchingCandidates(roots, target);
    const matches = exact.length ? exact : alternate;
    if (matches.length > 1) return { reason: 'ambiguous', candidates: matches.slice(0, 5) };
    if (matches.length === 1) return { reason: 'found', candidates: matches };
    return { reason: 'none', candidates: [] };
}

module.exports = { findMatchingMedia, findMatchingCandidates, explainMissingMatch };
