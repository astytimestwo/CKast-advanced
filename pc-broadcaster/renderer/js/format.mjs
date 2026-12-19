// Numbers and names as the window shows them. Pure: no DOM, so the tests
// can import it in Node.

const MINUS = '−';

export function clock(value) {
    const total = Math.max(0, Math.floor(Number(value) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const ss = String(seconds).padStart(2, '0');
    if (hours) return hours + ':' + String(minutes).padStart(2, '0') + ':' + ss;
    return minutes + ':' + ss;
}

export function runtime(value) {
    const minutes = Math.round((Number(value) || 0) / 60);
    if (!minutes) return '';
    const hours = Math.floor(minutes / 60);
    if (!hours) return minutes + ' min';
    const rest = minutes % 60;
    return rest ? hours + ' h ' + rest + ' min' : hours + ' h';
}

// Lip sync in whole milliseconds, with a real minus sign.
export function signedMs(ms) {
    const value = Math.round(Number(ms) || 0);
    if (value === 0) return '0 ms';
    return (value > 0 ? '+' : MINUS) + Math.abs(value) + ' ms';
}

export function signedSeconds(seconds) {
    const value = Math.round((Number(seconds) || 0) * 10) / 10;
    if (value === 0) return '0.0 s';
    return (value > 0 ? '+' : MINUS) + Math.abs(value).toFixed(1) + ' s';
}

export function mbps(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return '';
    return (number >= 10 ? Math.round(number) : Math.round(number * 10) / 10) + ' Mbps';
}

export function plural(count, one, many) {
    const number = Number(count) || 0;
    return number.toLocaleString('en-US') + ' ' + (number === 1 ? one : many);
}

export function bytes(value) {
    const number = Number(value) || 0;
    if (number >= 1e9) return (Math.round(number / 1e8) / 10) + ' GB';
    if (number >= 1e6) return Math.round(number / 1e6) + ' MB';
    if (number >= 1e3) return Math.round(number / 1e3) + ' KB';
    return number + ' B';
}

export function timeOfDay(ms) {
    if (!Number.isFinite(ms)) return '';
    return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function ago(ms, now = Date.now()) {
    if (!Number.isFinite(ms)) return '';
    const seconds = Math.max(0, Math.round((now - ms) / 1000));
    if (seconds < 10) return 'just now';
    if (seconds < 60) return seconds + ' s ago';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours + ' h ago';
    return timeOfDay(ms);
}

const LANGUAGES = {
    eng: 'English', en: 'English', hin: 'Hindi', hi: 'Hindi', spa: 'Spanish', es: 'Spanish',
    fre: 'French', fra: 'French', fr: 'French', ger: 'German', deu: 'German', de: 'German',
    ita: 'Italian', it: 'Italian', jpn: 'Japanese', ja: 'Japanese', kor: 'Korean', ko: 'Korean',
    chi: 'Chinese', zho: 'Chinese', zh: 'Chinese', rus: 'Russian', ru: 'Russian', por: 'Portuguese',
    pt: 'Portuguese', ara: 'Arabic', ar: 'Arabic', tam: 'Tamil', ta: 'Tamil', tel: 'Telugu', te: 'Telugu',
    mal: 'Malayalam', ml: 'Malayalam', ben: 'Bengali', bn: 'Bengali', mar: 'Marathi', mr: 'Marathi',
    urd: 'Urdu', ur: 'Urdu', kan: 'Kannada', kn: 'Kannada', pan: 'Punjabi', pa: 'Punjabi'
};

export function language(code) {
    const key = String(code || '').toLowerCase().split(/[-_]/)[0];
    if (!key || key === 'und') return '';
    return LANGUAGES[key] || key.toUpperCase();
}

const CODECS = {
    eac3: 'E-AC-3', ac3: 'AC-3', aac: 'AAC', dts: 'DTS', 'dts-hd': 'DTS-HD', truehd: 'TrueHD',
    flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', pcm_s16le: 'PCM', pcm_s24le: 'PCM',
    hevc: 'HEVC', h264: 'H.264', av1: 'AV1', vp9: 'VP9'
};

export function codec(name) {
    const key = String(name || '').toLowerCase();
    return CODECS[key] || key.toUpperCase();
}

export function channels(count) {
    const number = Number(count) || 0;
    if (number === 1) return 'Mono';
    if (number === 2) return 'Stereo';
    if (number === 6) return '5.1';
    if (number === 8) return '7.1';
    return number ? number + ' ch' : '';
}

// Release names to film titles: "Salt.and.Tide.2023.1080p.WEB-DL" becomes
// "Salt and Tide", 2023.
const RELEASE_TAG = /^(\d{3,4}p|4k|uhd|hdr|hdr10|dv|dovi|bluray|blu-ray|bdrip|brrip|remux|web|webrip|web-dl|webdl|hdtv|dvdrip|x264|x265|h264|h265|hevc|avc|aac|ac3|dts|ddp5|atmos|truehd|10bit|proper|repack|extended|unrated|imax|remastered|hdrip)$/i;

export function prettyTitle(name) {
    const stem = String(name || '').replace(/\\/g, '/').split('/').pop().replace(/\.[A-Za-z0-9]{2,4}$/, '');
    const words = stem.replace(/[[(]([^\])]*)[\])]/g, ' $1 ').replace(/[._]+/g, ' ').split(/\s+/).filter(Boolean);
    const title = [];
    let year = '';
    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (i > 0 && /^(19|20)\d\d$/.test(word)) { year = word; break; }
        if (i > 0 && RELEASE_TAG.test(word.replace(/-+$/, ''))) break;
        title.push(word);
    }
    const text = title.join(' ').replace(/\s+-\s*$/, '').trim();
    return { title: text || stem, year };
}

export function sameFileName(a, b) {
    const name = (value) => String(value || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
    return !!a && !!b && name(a) === name(b);
}
