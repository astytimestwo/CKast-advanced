'use strict';

// Minimal EBML (Matroska) reading helpers shared by the laptop library and
// the Matroska audio stripper.

async function readAt(fh, position, length) {
    const buf = Buffer.allocUnsafe(length);
    let filled = 0;
    while (filled < length) {
        const { bytesRead } = await fh.read(buf, filled, length - filled, position + filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
    }
    return buf.subarray(0, filled);
}

function readEbmlId(buf, off) {
    if (off >= buf.length) return null;
    const first = buf[off];
    let length = 1;
    let mask = 0x80;
    while (length <= 4 && !(first & mask)) {
        mask >>= 1;
        length++;
    }
    if (length > 4 || off + length > buf.length) return null;
    let id = 0;
    for (let i = 0; i < length; i++) id = id * 256 + buf[off + i];
    return { id, length };
}

function readEbmlSize(buf, off) {
    if (off >= buf.length) return null;
    const first = buf[off];
    let length = 1;
    let mask = 0x80;
    while (length <= 8 && !(first & mask)) {
        mask >>= 1;
        length++;
    }
    if (length > 8 || off + length > buf.length) return null;
    let value = first & (mask - 1);
    let allOnes = value === mask - 1;
    for (let i = 1; i < length; i++) {
        const byte = buf[off + i];
        value = value * 256 + byte;
        if (byte !== 0xFF) allOnes = false;
    }
    return { value, length, unknown: allOnes };
}

function readEbmlElement(buf, off) {
    const id = readEbmlId(buf, off);
    if (!id) return null;
    const size = readEbmlSize(buf, off + id.length);
    if (!size) return null;
    return {
        id: id.id,
        headerLength: id.length + size.length,
        size: size.value,
        unknownSize: size.unknown
    };
}

async function readEbmlElementAt(fh, position) {
    const buf = await readAt(fh, position, 12);
    return readEbmlElement(buf, 0);
}

function readUnsigned(buf, off, length) {
    let value = 0;
    for (let i = 0; i < length; i++) value = value * 256 + buf[off + i];
    return value;
}

function readFloat(buf, off, length) {
    if (length === 4) return buf.readFloatBE(off);
    if (length === 8) return buf.readDoubleBE(off);
    return null;
}

// Iterate the children of a master element held in `buf` between start/end.
function* ebmlChildren(buf, start, end) {
    let off = start;
    while (off < end) {
        const el = readEbmlElement(buf, off);
        if (!el || el.unknownSize) return;
        const dataStart = off + el.headerLength;
        const dataEnd = dataStart + el.size;
        if (dataEnd > end) return;
        yield { id: el.id, offset: off, dataStart, dataEnd };
        off = dataEnd;
    }
}

module.exports = {
    readAt,
    readEbmlId,
    readEbmlSize,
    readEbmlElement,
    readEbmlElementAt,
    readUnsigned,
    readFloat,
    ebmlChildren
};
