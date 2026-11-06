const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../tizen-web-vlc/js/settings.js'), 'utf8');
const KEY = 'vlctv_settings_v1';

function load(stored) {
    const storage = stored === undefined ? {} : { [KEY]: JSON.stringify(stored) };
    const ctx = vm.createContext({
        JSON, Math,
        localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = v; } }
    });
    vm.runInContext(SOURCE + '\nthis.Settings = Settings;', ctx);
    return { Settings: ctx.Settings, saved: () => JSON.parse(storage[KEY] || 'null') };
}

test('a fresh TV defaults to English subtitles', () => {
    assert.equal(load().Settings.get('subtitleLang'), 'en');
});

test('a TV that saved the old "off" default moves to English once', () => {
    const t = load({ subtitleLang: 'off', audioLang: '' });
    assert.equal(t.Settings.get('subtitleLang'), 'en');
    assert.equal(t.saved().subtitleLang, 'en');
});

test('choosing Off after the switch sticks', () => {
    const first = load({ subtitleLang: 'off' });
    first.Settings.set('subtitleLang', 'off');
    const again = load(first.saved());
    assert.equal(again.Settings.get('subtitleLang'), 'off');
});

test('an existing non-off choice is kept', () => {
    assert.equal(load({ subtitleLang: 'hi' }).Settings.get('subtitleLang'), 'hi');
});
