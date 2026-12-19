'use strict';
// Draws CKast's icons: a film frame with its optical soundtrack beside it
// (picture on the TV, sound from the laptop). No image tools needed:
//   node scripts/make-icons.js
// writes electron/assets/icon.png (256 px), tray.png (16 px) and tray@2x.png.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(buffer) {
    let c = 0xffffffff;
    for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
}

function png(size, rgba) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;  // bit depth
    header[9] = 6;  // RGBA
    const rows = Buffer.alloc(size * (size * 4 + 1));
    for (let y = 0; y < size; y++) {
        rows[y * (size * 4 + 1)] = 0;
        rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

// Signed distance to a rounded box centred at (cx, cy).
function roundedBox(x, y, cx, cy, halfW, halfH, radius) {
    const qx = Math.abs(x - cx) - halfW + radius;
    const qy = Math.abs(y - cy) - halfH + radius;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

// The mark, in a 24-unit box: frame outline and soundtrack squiggle.
function markCoverage(x, y, stroke) {
    const frame = Math.abs(roundedBox(x, y, 14.5, 12, 5.75, 7.25, 2)) - stroke / 2;
    const sx = 4.5 + 0.75 * Math.sin(((y - 3.75) / 3.75) * Math.PI);
    const slope = 0.75 * Math.PI / 3.75 * Math.cos(((y - 3.75) / 3.75) * Math.PI);
    const inRange = y >= 3.75 - stroke / 2 && y <= 18.75 + stroke / 2;
    const sound = inRange ? Math.abs(x - sx) / Math.sqrt(1 + slope * slope) - stroke / 2 : Infinity;
    return { frame, sound };
}

function draw(size, { background, frameColor, soundColor, stroke, inset }) {
    const rgba = Buffer.alloc(size * size * 4);
    const samples = 4;
    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let sy = 0; sy < samples; sy++) {
                for (let sx = 0; sx < samples; sx++) {
                    const x = (px + (sx + 0.5) / samples) / size;
                    const y = (py + (sy + 0.5) / samples) / size;
                    let color = null;
                    if (background && roundedBox(x, y, 0.5, 0.5, 0.5, 0.5, 0.22) <= 0) color = background;
                    // Map the mark's 24-unit box into the icon, leaving `inset` around it.
                    const u = (x - inset) / (1 - 2 * inset) * 24;
                    const v = (y - inset) / (1 - 2 * inset) * 24 + 0.25;
                    const mark = markCoverage(u, v, stroke);
                    if (mark.frame <= 0) color = frameColor;
                    if (mark.sound <= 0) color = soundColor;
                    if (color) { r += color[0]; g += color[1]; b += color[2]; a += 1; }
                }
            }
            const n = samples * samples;
            const offset = (py * size + px) * 4;
            if (a) {
                rgba[offset] = Math.round(r / a);
                rgba[offset + 1] = Math.round(g / a);
                rgba[offset + 2] = Math.round(b / a);
            }
            rgba[offset + 3] = Math.round((a / n) * 255);
        }
    }
    return png(size, rgba);
}

const INK = [19, 18, 17];
const PAPER = [236, 230, 218];
const LAMP = [233, 169, 79];
const out = path.join(__dirname, '..', 'electron', 'assets');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.png'), draw(256, { background: INK, frameColor: PAPER, soundColor: LAMP, stroke: 1.6, inset: 0.16 }));
fs.writeFileSync(path.join(out, 'tray.png'), draw(16, { background: null, frameColor: PAPER, soundColor: LAMP, stroke: 2.2, inset: 0 }));
fs.writeFileSync(path.join(out, 'tray@2x.png'), draw(32, { background: null, frameColor: PAPER, soundColor: LAMP, stroke: 2, inset: 0 }));
console.log('Wrote icon.png, tray.png and tray@2x.png to', out);
