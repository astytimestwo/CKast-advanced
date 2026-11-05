/**
 * Automated Verification Suite for VLC Tizen Web App (CKast-advanced)
 * Target: tizen-web-vlc
 * Zero external dependencies (uses native Node.js core modules: fs, path, child_process, vm, assert).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const vm = require('vm');
const assert = require('assert');

const rootDir = path.resolve(__dirname, '..');
const jsDir = path.join(rootDir, 'js');
const serviceFile = path.join(rootDir, 'service', 'service.js');
const indexHtmlFile = path.join(rootDir, 'index.html');
const configXmlFile = path.join(rootDir, 'config.xml');

let totalSuites = 0;
let passedSuites = 0;
let failedSuites = 0;

function runSuite(name, fn) {
    totalSuites++;
    console.log(`\n========================================`);
    console.log(`RUNNING SUITE ${totalSuites}: ${name}`);
    console.log(`========================================`);
    try {
        fn();
        passedSuites++;
        console.log(`[PASS] Suite ${totalSuites}: ${name}\n`);
    } catch (err) {
        failedSuites++;
        console.error(`[FAIL] Suite ${totalSuites}: ${name}`);
        console.error(`Error details: ${err.message}`);
        if (err.stack) console.error(err.stack);
    }
}

// -----------------------------------------------------------------------------
// Suite 1: Syntax Validation (`node -c`) across all JS files
// -----------------------------------------------------------------------------
runSuite('Syntax Validation (node -c)', () => {
    const jsFiles = fs.readdirSync(jsDir)
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(jsDir, f));
    
    if (fs.existsSync(serviceFile)) {
        jsFiles.push(serviceFile);
    }

    console.log(`Found ${jsFiles.length} JavaScript files to validate.`);
    assert.strictEqual(jsFiles.length, 16, `Expected 16 JS files (15 in js/, 1 in service/), found ${jsFiles.length}`);

    for (const file of jsFiles) {
        const relPath = path.relative(rootDir, file);
        try {
            execFileSync(process.execPath, ['-c', file], { stdio: 'pipe' });
            console.log(`  ✓ Syntax OK: ${relPath}`);
        } catch (err) {
            throw new Error(`Syntax check failed for ${relPath}: ${err.stderr ? err.stderr.toString() : err.message}`);
        }
    }
});

// -----------------------------------------------------------------------------
// Suite 2: HTML Integrity & Script Order Validator
// -----------------------------------------------------------------------------
runSuite('HTML Integrity & Script Order Validator', () => {
    assert(fs.existsSync(indexHtmlFile), `index.html not found at ${indexHtmlFile}`);
    const html = fs.readFileSync(indexHtmlFile, 'utf8');

    // Extract <head> section
    const headMatch = html.match(/<head[\s\S]*?<\/head>/i);
    assert(headMatch, '<head> element not found in index.html');
    const headContent = headMatch[0];

    // Assert global window.reject inline guard appears in <head> BEFORE $WEBAPIS/webapis/webapis.js
    const webapisIndex = headContent.indexOf('$WEBAPIS/webapis/webapis.js');
    assert(webapisIndex !== -1, '$WEBAPIS/webapis/webapis.js script tag not found in <head>');

    const rejectGuardIndex = headContent.search(/window\.reject\s*=/);
    assert(rejectGuardIndex !== -1, 'Inline script defining window.reject not found in <head>');

    assert(
        rejectGuardIndex < webapisIndex,
        `Inline script defining window.reject (at index ${rejectGuardIndex}) must appear BEFORE $WEBAPIS/webapis/webapis.js script tag (at index ${webapisIndex}) in <head>`
    );
    console.log(`  ✓ Inline window.reject guard occurs before $WEBAPIS script in <head>`);

    // Assert <object id="player-object" type="application/avplayer"> exists
    const playerObjectRegex = /<object\s+[^>]*id=["']player-object["'][^>]*type=["']application\/avplayer["'][^>]*>/i;
    const playerObjectRegexAlt = /<object\s+[^>]*type=["']application\/avplayer["'][^>]*id=["']player-object["'][^>]*>/i;
    assert(
        playerObjectRegex.test(html) || playerObjectRegexAlt.test(html),
        '<object id="player-object" type="application/avplayer"> not found in index.html'
    );
    console.log(`  ✓ <object id="player-object" type="application/avplayer"> element verified.`);
});

// -----------------------------------------------------------------------------
// Suite 3: CSP & Tizen Manifest Security Policy Validator
// -----------------------------------------------------------------------------
runSuite('CSP & Tizen Manifest Security Policy Validator', () => {
    assert(fs.existsSync(configXmlFile), `config.xml not found at ${configXmlFile}`);
    const configXml = fs.readFileSync(configXmlFile, 'utf8');

    // Assert CSP tag exists
    const cspMatch = configXml.match(/<tizen:content-security-policy>([\s\S]*?)<\/tizen:content-security-policy>/i);
    assert(cspMatch, '<tizen:content-security-policy> tag missing in config.xml');
    const cspContent = cspMatch[1];

    // Assert CSP connect-src includes * ws: wss: and http://127.0.0.1:8127
    assert(cspContent.includes('connect-src'), 'CSP missing connect-src directive');
    assert(cspContent.includes('ws:'), 'CSP connect-src missing ws:');
    assert(cspContent.includes('wss:'), 'CSP connect-src missing wss:');
    assert(cspContent.includes('http://127.0.0.1:8127'), 'CSP connect-src missing http://127.0.0.1:8127');
    console.log(`  ✓ CSP policy includes connect-src with ws:, wss:, and http://127.0.0.1:8127`);

    // Assert required privileges
    const requiredPrivileges = [
        'http://tizen.org/privilege/internet',
        'http://tizen.org/privilege/network.public',
        'http://tizen.org/privilege/application.launch',
        'http://tizen.org/privilege/mediastorage',
        'http://tizen.org/privilege/externalstorage',
        'http://tizen.org/privilege/filesystem.read',
        'http://tizen.org/privilege/filesystem.write',
        'http://tizen.org/privilege/download'
    ];

    for (const priv of requiredPrivileges) {
        assert(
            configXml.includes(`name="${priv}"`),
            `Missing required privilege in config.xml: ${priv}`
        );
    }
    console.log(`  ✓ All ${requiredPrivileges.length} required Tizen privileges verified in config.xml`);
});

// -----------------------------------------------------------------------------
// Suite 4: Static Reject Scope Audit
// -----------------------------------------------------------------------------
runSuite('Static Reject Scope Audit', () => {
    const jsFiles = fs.readdirSync(jsDir)
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(jsDir, f));

    assert.strictEqual(jsFiles.length, 15, `Expected 15 JS files in js/, found ${jsFiles.length}`);

    const violations = [];

    for (const file of jsFiles) {
        const code = fs.readFileSync(file, 'utf8');
        const lines = code.split('\n');

        lines.forEach((line, idx) => {
            // Strip single-line comments, block comments, and string literals
            const cleanLine = line
                .replace(/\/\/.*/, '')
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/(["'])(?:(?=(\\?))\2[\s\S])*?\1/g, '""')
                .replace(/`[\s\S]*?`/g, '""');
            
            // Look for reject as identifier
            const rejectRegex = /(?<![\w$.])reject\b/g;
            let match;
            while ((match = rejectRegex.exec(cleanLine)) !== null) {
                const charBefore = cleanLine.substring(Math.max(0, match.index - 1), match.index);
                if (charBefore === '.') {
                    // Property access like obj.reject or window.reject
                    continue;
                }

                // Check if this line defines reject (e.g. function(resolve, reject), var reject =, let reject =, const reject =)
                const isDefinition = /\b(function|var|let|const|param|\(?\s*[\w$]+\s*,\s*reject)\b/.test(cleanLine) ||
                                     /reject\s*=|function\s*\([^)]*reject/.test(cleanLine);

                // If un-namespaced reject reference is found without declaration in same line or global polyfill
                if (!isDefinition) {
                    // Check if file itself has polyfill or local parameter context
                    const hasLocalDeclaration = /var\s+reject\s*=|function\s*\([^)]*reject\s*[,)]|\(resolve,\s*reject\)/.test(code);
                    if (!hasLocalDeclaration) {
                        violations.push({
                            file: path.relative(rootDir, file),
                            line: idx + 1,
                            code: line.trim()
                        });
                    }
                }
            }
        });
    }

    assert.strictEqual(
        violations.length,
        0,
        `Found ${violations.length} un-namespaced 'reject' violations:\n` +
        violations.map(v => `  ${v.file}:${v.line} -> ${v.code}`).join('\n')
    );

    console.log(`  ✓ Audited all 15 JS files in js/: 0 un-namespaced reject references found.`);
});

// -----------------------------------------------------------------------------
// Suite 5: Node vm Synthetic Runtime Initialization Test
// -----------------------------------------------------------------------------
runSuite('Node vm Synthetic Runtime Initialization', () => {
    // Construct mock DOM / WebAPI environment in Node vm
    const listeners = {};
    const mockElement = () => {
        const el = {
            style: {
                setProperty: () => {},
                getPropertyValue: () => ''
            },
            setAttribute: () => {},
            getAttribute: () => null,
            removeAttribute: () => {},
            appendChild: (child) => child,
            removeChild: () => {},
            addEventListener: (event, fn) => {
                listeners[event] = listeners[event] || [];
                listeners[event].push(fn);
            },
            removeEventListener: () => {},
            classList: { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} },
            focus: () => {},
            blur: () => {},
            querySelector: () => mockElement(),
            querySelectorAll: () => [],
            getElementsByTagName: () => [],
            innerText: '',
            textContent: '',
            innerHTML: '',
            value: '',
            src: ''
        };
        return el;
    };

    const rootElement = mockElement();
    const headElement = mockElement();
    const bodyElement = mockElement();

    const mockDocument = {
        readyState: 'complete',
        documentElement: rootElement,
        head: headElement,
        body: bodyElement,
        createElement: () => mockElement(),
        getElementById: () => mockElement(),
        querySelector: () => mockElement(),
        querySelectorAll: () => [],
        getElementsByTagName: () => [],
        addEventListener: (event, fn) => {
            listeners[event] = listeners[event] || [];
            listeners[event].push(fn);
        },
        removeEventListener: () => {}
    };

    const mockWebapis = {
        avplay: {
            getSelectTrackInfo: () => [],
            getCurrentStreamInfo: () => [],
            getState: () => 'NONE',
            close: () => {},
            open: () => {},
            setListener: () => {},
            setDisplayRect: () => {},
            prepareAsync: () => {},
            play: () => {},
            stop: () => {},
            pause: () => {},
            seekTo: () => {}
        },
        productinfo: {
            getDuid: () => 'MOCK-DUID-12345',
            getModelCode: () => 'MOCK-MODEL-2026',
            getFirmware: () => 'T-KTM2ELAKUC-1000.0'
        },
        appcommon: {
            setScreenSaver: () => {}
        }
    };

    const mockTizen = {
        tvinputdevice: {
            registerKey: () => {},
            getSupportedKeys: () => []
        },
        application: {
            getCurrentApplication: () => ({
                exit: () => {}
            }),
            launch: () => {}
        },
        filesystem: {
            resolve: (path, success) => {
                if (success) success({ listFiles: (cb) => cb([]) });
            }
        }
    };

    const localStorageMap = {};
    const mockLocalStorage = {
        getItem: (k) => localStorageMap[k] || null,
        setItem: (k, v) => { localStorageMap[k] = String(v); },
        removeItem: (k) => { delete localStorageMap[k]; },
        clear: () => { Object.keys(localStorageMap).forEach(k => delete localStorageMap[k]); }
    };

    const sandbox = {
        console: console,
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        setInterval: setInterval,
        clearInterval: clearInterval,
        addEventListener: (event, fn) => {
            listeners[event] = listeners[event] || [];
            listeners[event].push(fn);
        },
        removeEventListener: () => {},
        dispatchEvent: () => true,
        document: mockDocument,
        webapis: mockWebapis,
        tizen: mockTizen,
        localStorage: mockLocalStorage,
        sessionStorage: mockLocalStorage,
        location: { href: 'http://localhost/', host: 'localhost', search: '', hash: '' },
        navigator: { userAgent: 'Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.42 Tizen/5.0' },
        XMLHttpRequest: function () {
            this.open = () => {};
            this.setRequestHeader = () => {};
            this.send = () => {};
        },
        Image: function () {},
        URL: global.URL
    };

    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    const context = vm.createContext(sandbox);

    // Initial global reject guard (from index.html head)
    const initScript = `
        var reject = function (err) {
            if (window.console && console.warn) console.warn('[Tizen Guard] reject:', err);
        };
        window.reject = reject;
        try { if (typeof self !== 'undefined') self.reject = reject; } catch (e) {}
        try { if (typeof globalThis !== 'undefined') globalThis.reject = reject; } catch (e) {}
    `;
    vm.runInContext(initScript, context, { filename: 'inline-guard.js' });

    // Script files in load order matching index.html
    const scriptFiles = [
        'debug.js',
        'remote.js',
        'ui.js',
        'settings.js',
        'browser.js',
        'mp4-subs.js',
        'mkv-subs.js',
        'player.js',
        'qrcode.js',
        'url-drop.js',
        'server.js',
        'smb.js',
        'ckast-sync.js',
        'laptop.js',
        'app.js'
    ];

    console.log(`Executing ${scriptFiles.length} scripts in Node.js VM synthetic environment...`);

    for (const file of scriptFiles) {
        const filePath = path.join(jsDir, file);
        const code = fs.readFileSync(filePath, 'utf8');
        vm.runInContext(code, context, { filename: file });
        console.log(`  ✓ Loaded in VM: ${file}`);
    }

    assert(typeof context.window.reject === 'function', 'window.reject must be a function after module loading');
    console.log(`  ✓ Synthetic VM runtime initialization completed with 0 exceptions.`);
});

// Summary
console.log(`\n========================================`);
console.log(`SUMMARY: ${passedSuites}/${totalSuites} suites passed (${failedSuites} failed)`);
console.log(`========================================\n`);

// Timers started by the app scripts inside the synthetic runtime (connection
// retries, polling) must not keep the verifier alive.
process.exit(failedSuites > 0 ? 1 : 0);
