const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const rendererDir = path.join(__dirname, '../renderer');

test('desktop renderer has its four distinct views', () => {
    const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
    for (const id of ['library-view', 'player-view', 'mirror-view', 'settings-view']) {
        assert.ok(html.includes(id));
    }
    assert.ok(html.includes('movie-grid'));
    assert.ok(html.includes('resume-card'));
    assert.ok(html.includes('setup-overlay'));
});

test('desktop visual system uses the approved warm palette', () => {
    const css = fs.readFileSync(path.join(rendererDir, 'styles.css'), 'utf8');
    assert.match(css, /--canvas:\s*#faf9f5/);
    assert.match(css, /--primary:\s*#cc785c/);
    assert.match(css, /--surface-dark:\s*#181715/);
    assert.match(css, /Garamond/);
});

test('renderer drives only the preload bridge', () => {
    const source = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');
    assert.match(source, /window\.ckast/);
    assert.doesNotMatch(source, /require\(|ipcRenderer|fetch\(/);
});

test('now playing uses bounded compact media-title styling', () => {
    const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(rendererDir, 'styles.css'), 'utf8');

    assert.match(html, /id=['"]player-page-title['"][^>]*class=['"]player-title['"]/);
    assert.match(html, /id=['"]player-page-lede['"]/);
    assert.match(html, /id=['"]dialog-title['"][^>]*class=['"]dialog-title['"]/);
    assert.match(css, /\.player-title\{[^}]*-webkit-line-clamp:2/);
    assert.match(css, /\.dialog-title\{[^}]*-webkit-line-clamp:3/);
    assert.match(css, /#player-view\{[^}]*padding-top:36px/);
    assert.match(css, /#player-view \.player-stage\{[^}]*min-height:260px/);
    assert.match(css, /#player-view \.control-card\{[^}]*padding:20px/);
});

test('renderer clears stale movie presentation after MPV stops', () => {
    const source = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');

    assert.match(source, /item=player\.loaded\?currentItem\(\):null/);
    assert.match(source, /player-page-lede/);
    assert.match(source, /title\.title=item\?item\.title:''/);
    assert.match(source, /player\.loaded\?\(player\.paused\?'Paused locally/);
});

test('picture controls send and restore bounded subtitle delay', () => {
    const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
    const source = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');

    assert.match(
        html,
        /id=['"]subtitle-delay['"][^>]*min=['"]-10['"][^>]*max=['"]10['"][^>]*step=['"]\.05['"]/
    );
    assert.match(html, /Positive values show subtitles later/);
    assert.match(source, /subtitleDelay:Number\(el\('subtitle-delay'\)\.value\)\|\|0/);
    assert.match(source, /el\('subtitle-delay'\)\.value=Number\.isFinite\(status\.streamOptions\.subtitleDelay\)/);
});
