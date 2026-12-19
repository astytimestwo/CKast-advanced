'use strict';
// ckast://app/ serves the window's own files; ckast://media/<id> serves a
// movie's poster or thumbnail. Nothing is loaded from the network.

const fs = require('fs');
const path = require('path');

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2'
};

// The same policy is in index.html; sending it as a header too covers every
// response, including ones that are not HTML.
const CONTENT_SECURITY_POLICY = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' ckast:",
    "font-src 'self'",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
].join('; ');

function contentTypeFor(file) {
    return CONTENT_TYPES[path.extname(file).toLowerCase()] || null;
}

// A path under root, or null for anything outside it or of an unknown type.
function resolveRendererFile(root, pathname) {
    let relative;
    try { relative = decodeURIComponent(pathname || '').replace(/^\/+/, '') || 'index.html'; } catch (_) { return null; }
    if (relative.includes('\0')) return null;
    const base = path.resolve(root);
    const target = path.resolve(base, relative);
    if (target !== base && !target.startsWith(base + path.sep)) return null;
    return contentTypeFor(target) ? target : null;
}

function notFound() {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

async function fileResponse(file, readFile = fs.promises.readFile) {
    try {
        const body = await readFile(file);
        return new Response(body, {
            status: 200,
            headers: {
                'content-type': contentTypeFor(file),
                'content-security-policy': CONTENT_SECURITY_POLICY,
                'x-content-type-options': 'nosniff',
                'cache-control': 'no-store'
            }
        });
    } catch (_) {
        return notFound();
    }
}

function createAppProtocolHandler({ rendererRoot, artworkPath, readFile }) {
    return async (request) => {
        let url;
        try { url = new URL(request.url); } catch (_) { return notFound(); }
        if (url.hostname === 'media') {
            let id = '';
            try { id = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch (_) { return notFound(); }
            const file = id ? artworkPath(id) : null;
            return file && contentTypeFor(file) ? fileResponse(file, readFile) : notFound();
        }
        if (url.hostname !== 'app') return notFound();
        const file = resolveRendererFile(rendererRoot, url.pathname);
        return file ? fileResponse(file, readFile) : notFound();
    };
}

module.exports = { CONTENT_SECURITY_POLICY, contentTypeFor, createAppProtocolHandler, resolveRendererFile };
