'use strict';
// The movie folder as the desktop app shows it: runtime, picture size,
// bitrate, which movies are too heavy for Wi-Fi, and what subtitles exist.

const path = require('node:path');

const LANGUAGE_NAMES = {
    eng: 'English', en: 'English', hin: 'Hindi', hi: 'Hindi',
    spa: 'Spanish', es: 'Spanish', fre: 'French', fra: 'French', fr: 'French',
    ger: 'German', deu: 'German', de: 'German', ita: 'Italian', it: 'Italian',
    jpn: 'Japanese', ja: 'Japanese', kor: 'Korean', ko: 'Korean', chi: 'Chinese', zho: 'Chinese', zh: 'Chinese',
    rus: 'Russian', ru: 'Russian', por: 'Portuguese', pt: 'Portuguese', ara: 'Arabic', ar: 'Arabic',
    tam: 'Tamil', ta: 'Tamil', tel: 'Telugu', te: 'Telugu', mal: 'Malayalam', ml: 'Malayalam',
    ben: 'Bengali', bn: 'Bengali', mar: 'Marathi', mr: 'Marathi', urd: 'Urdu', ur: 'Urdu',
    kan: 'Kannada', kn: 'Kannada', pan: 'Punjabi', pa: 'Punjabi', guj: 'Gujarati', gu: 'Gujarati'
};

function languageName(code) {
    const key = String(code || '').toLowerCase().split(/[-_]/)[0];
    if (!key || key === 'und') return '';
    return LANGUAGE_NAMES[key] || key.toUpperCase();
}

// Same formula as the TV list (laptopLibrary.averageMbps): size over runtime.
function averageMbps(sizeBytes, durationSeconds, fallbackBitrate = 0) {
    if (Number.isFinite(sizeBytes) && sizeBytes > 0 && Number.isFinite(durationSeconds) && durationSeconds > 0) {
        return sizeBytes * 8 / durationSeconds / 1e6;
    }
    return Number(fallbackBitrate) > 0 ? Number(fallbackBitrate) / 1e6 : null;
}

function pictureLabel(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (!w && !h) return '';
    if (w >= 3200 || h >= 2000) return '4K';
    if (w >= 1800 || h >= 1000) return '1080p';
    if (w >= 1200 || h >= 700) return '720p';
    return 'SD';
}

function subtitleSummary(media, externalSubtitles) {
    const tracks = media && Array.isArray(media.subtitles) ? media.subtitles : [];
    const text = [];
    const picture = [];
    for (const track of tracks) {
        const entry = { language: languageName(track.language), title: String(track.title || ''), codec: String(track.codec || '') };
        if (track.burnInSupport === 'unsupported') picture.push(entry);
        else text.push(entry);
    }
    const external = (externalSubtitles || []).map((subtitle) => ({
        fileName: subtitle.fileName,
        language: languageName(subtitle.language) || subtitle.language || ''
    }));
    const sendable = (entry) => /^(English|Hindi)$/.test(entry.language) || /english|hindi/i.test(entry.title);
    return {
        text,
        picture,
        external,
        // English or Hindi the laptop can send to the TV automatically.
        sendable: text.some(sendable) || external.length > 0,
        pictureOnly: picture.length > 0 && !text.some(sendable) && external.length === 0
    };
}

// artworkUrl(item) names the poster or thumbnail for the window, if any.
function publicLibraryItem(item, { maxMbps = 25, artworkUrl = null } = {}) {
    const media = item.media || {};
    const video = Array.isArray(media.video) && media.video[0] ? media.video[0] : {};
    const mbps = averageMbps(Number(item.size), Number(item.duration), media.bitrate);
    const relativePath = String(item.relativePath || '');
    const folder = path.dirname(relativePath);
    return {
        id: item.id,
        title: item.title,
        fileName: path.basename(String(item.filePath || relativePath)),
        relativePath,
        folder: folder === '.' ? '' : folder,
        duration: Number(item.duration) || 0,
        width: Number(item.width) || 0,
        height: Number(item.height) || 0,
        picture: pictureLabel(item.width, item.height),
        videoCodec: String(video.codec || ''),
        sizeBytes: Number(item.size) || 0,
        mbps: mbps === null ? null : Math.round(mbps * 10) / 10,
        overLimit: mbps !== null && mbps > maxMbps,
        audioTracks: (Array.isArray(media.audio) ? media.audio : []).map((track) => ({
            language: languageName(track.language),
            codec: String(track.codec || ''),
            channels: Number(track.channels) || 0
        })),
        subtitles: subtitleSummary(media, item.externalSubtitles),
        hasPreview: !!item.previewPath,
        artwork: item.previewPath && typeof artworkUrl === 'function' ? artworkUrl(item) : null,
        modifiedAt: Number(item.modifiedAt) || 0
    };
}

function publicLibrary(snapshot, { maxMbps = 25, artworkUrl = null } = {}) {
    const items = (snapshot.items || []).map((item) => publicLibraryItem(item, { maxMbps, artworkUrl }));
    const errors = snapshot.error ? String(snapshot.error).split('; ').filter(Boolean) : [];
    return {
        root: snapshot.root,
        revision: snapshot.revision,
        scanning: !!snapshot.scanning,
        errors,
        maxMbps,
        items,
        counts: {
            total: items.length,
            streamable: items.filter((item) => !item.overLimit).length,
            usbOnly: items.filter((item) => item.overLimit).length
        }
    };
}

// The library movie the TV is playing: the file MPV opened, else the same
// file name (the TV may play a USB copy of a movie that is also here).
function findLibraryMovie(items, { playerFile = '', tvFile = '' } = {}) {
    if (playerFile) {
        const byPath = items.find((item) => item.filePath && path.resolve(item.filePath) === path.resolve(playerFile));
        if (byPath) return byPath;
    }
    const name = path.basename(String(tvFile).replace(/\\/g, '/')).toLowerCase();
    if (!name) return null;
    const stem = path.parse(name).name;
    return items.find((item) => path.basename(item.filePath || '').toLowerCase() === name) ||
        items.find((item) => path.parse(path.basename(item.filePath || '')).name.toLowerCase() === stem) ||
        null;
}

module.exports = { averageMbps, languageName, pictureLabel, publicLibrary, publicLibraryItem, subtitleSummary, findLibraryMovie };
