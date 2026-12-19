// Settings: the movie folder, launch at sign-in (off unless turned on), the
// playback tools, the network, keyboard shortcuts and a short about.

import { h, icon, setText, show, setAttr, setData, syncList } from '../dom.mjs';
import * as model from '../model.mjs';

const SIGN_IN = {
    linux: 'Start CKast when you sign in to your desktop.',
    win32: 'Start CKast when you sign in to Windows.',
    darwin: 'Start CKast when you sign in to your Mac.'
};

function row(title, description, actions, extra = null) {
    return h('div', { class: 'setting' },
        h('div', { class: 'setting-text' }, h('h3', { class: 'section-title' }, title), description ? h('p', {}, description) : null),
        h('div', { class: 'setting-actions' }, actions),
        extra);
}

export function createSettings(ctx) {
    const root = document.getElementById('view-settings');

    // Movie folder
    const folderPath = h('p', { class: 'mono-path' });
    const changeFolder = h('button', { class: 'btn', type: 'button' }, icon('folder'), 'Change');
    const openFolder = h('button', { class: 'btn quiet', type: 'button' }, icon('folder-open'), 'Open');

    // Launch at sign-in
    const signIn = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': 'signin-title' });
    const signInText = h('p', {});

    // Tools
    const toolRows = h('div', { class: 'tool-rows' });
    const toolsHint = h('div', { class: 'setting-wide' });
    const checkTools = h('button', { class: 'btn', type: 'button' }, icon('refresh-cw'), 'Check again');
    const installTools = h('button', { class: 'btn primary', type: 'button', hidden: true }, 'Install');
    const toolsProgress = h('div', { class: 'progress setting-wide', hidden: true }, h('i'));

    // Network
    const addressList = h('ul', { class: 'help-list' });

    root.append(
        h('div', { class: 'page-head' }, h('div', {},
            h('h1', { class: 'page-title', id: 'settings-heading' }, 'Settings'),
            h('p', { class: 'lede' }, 'Picture on the TV, sound on this laptop. These are the few things to set.'))),
        h('div', { class: 'settings' },
            h('section', { class: 'panel', 'aria-label': 'Movies' },
                row('Movie folder', null, [changeFolder, openFolder], h('div', { class: 'setting-wide' }, folderPath,
                    h('p', { class: 'meta' }, 'Folders inside it count too. The TV streams from here, and plays laptop sound for USB movies with the same file name.'))),
                h('div', { class: 'setting' },
                    h('div', { class: 'setting-text' }, h('h3', { class: 'section-title', id: 'signin-title' }, 'Launch at sign-in'), signInText),
                    h('div', { class: 'setting-actions' }, signIn))),
            h('section', { class: 'panel', 'aria-labelledby': 'tools-title' },
                h('div', { class: 'setting' },
                    h('div', { class: 'setting-text' }, h('h3', { class: 'section-title', id: 'tools-title' }, 'Playback tools'),
                        h('p', {}, 'MPV plays the sound. FFmpeg and FFprobe read movies and subtitles.')),
                    h('div', { class: 'setting-actions' }, installTools, checkTools),
                    h('div', { class: 'setting-wide' }, toolRows),
                    toolsProgress,
                    toolsHint)),
            h('section', { class: 'panel', 'aria-labelledby': 'network-title' },
                h('div', { class: 'setting' },
                    h('div', { class: 'setting-text' }, h('h3', { class: 'section-title', id: 'network-title' }, 'Network'),
                        h('p', { id: 'network-text' }, 'The TV finds this laptop by itself, on port 8080 only. Type an address into the TV app only if it asks.')),
                    h('div', { class: 'setting-wide' }, addressList))),
            h('section', { class: 'panel', 'aria-labelledby': 'keys-title' },
                h('div', { class: 'setting' },
                    h('div', { class: 'setting-text' }, h('h3', { class: 'section-title', id: 'keys-title' }, 'Keyboard')),
                    h('div', { class: 'setting-wide shortcuts' },
                        h('span', { class: 'keys' }, h('kbd', {}, '['), h('kbd', {}, ']')), h('span', {}, 'Lip sync: sound 10 ms earlier or later. Hold Shift for 50 ms'),
                        h('span', { class: 'keys' }, h('kbd', {}, 'Ctrl'), h('kbd', {}, 'Z')), h('span', {}, 'Undo the last lip-sync change'),
                        h('span', { class: 'keys' }, h('kbd', {}, 'Ctrl'), h('kbd', {}, '1'), h('span', { class: 'meta' }, 'to'), h('kbd', {}, '4')), h('span', {}, 'Tonight, Library, Wi-Fi check, Settings'),
                        h('span', { class: 'keys' }, h('kbd', {}, '/')), h('span', {}, 'Search the library')))),
            h('section', { class: 'panel about', 'aria-labelledby': 'about-title' },
                h('div', { class: 'setting' },
                    h('div', { class: 'setting-text' },
                        h('h3', { class: 'section-title', id: 'about-title' }, 'About CKast'),
                        h('p', { id: 'about-version' }, 'CKast')),
                    h('div', { class: 'setting-wide' },
                        h('ul', { class: 'help-list' },
                            h('li', {}, 'The TV shows the picture and this laptop plays the sound through MPV, kept in step over your home Wi-Fi.'),
                            h('li', {}, 'Play a movie on the TV from USB, or choose Laptop to stream it from your movie folder. For USB movies, keep a copy with the same file name in the movie folder so the laptop has the sound.'),
                            h('li', {}, 'Movies over the streaming limit play from USB. Use Wi-Fi check to see what your TV can take.'),
                            h('li', {}, 'English and Hindi subtitles from the movie, or from an .srt next to it, appear in the TV’s subtitle menu by themselves.'),
                            h('li', { id: 'about-subtitle-page' }, 'In a browser on this laptop, http://127.0.0.1:8080/subtitles/ sends an SRT too.')))))));

    changeFolder.addEventListener('click', () => ctx.run(() => ctx.bridge.library.chooseRoot()).then((library) => { if (library) ctx.setLibrary(library); }));
    openFolder.addEventListener('click', () => ctx.run(() => ctx.bridge.library.openRoot()));
    signIn.addEventListener('click', async () => {
        const enabled = signIn.getAttribute('aria-checked') !== 'true';
        const preferences = await ctx.run(() => ctx.bridge.settings.setLaunchAtSignIn(enabled), {
            success: enabled ? 'CKast starts when you sign in' : 'CKast no longer starts at sign-in'
        });
        if (preferences) ctx.setPreferences(preferences);
    });
    checkTools.addEventListener('click', () => ctx.run(() => ctx.bridge.tools.check()).then((tools) => {
        if (!tools) return;
        ctx.setTools(tools);
        ctx.toast(tools.ready ? 'MPV, FFmpeg and FFprobe are all here' : 'Still missing: ' + model.joinList(model.tools(tools).missingLabels), tools.ready ? 'good' : 'bad');
    }));
    installTools.addEventListener('click', () => ctx.run(() => ctx.bridge.tools.install(), { success: 'Playback tools are ready' }).then((tools) => { if (tools) ctx.setTools(tools); }));

    function toolRow() {
        return h('div', { class: 'tool-row' }, h('i', { class: 'dot' }), h('span', { class: 'tool-name' }),
            h('span', { class: 'tool-purpose' }, h('span', { class: 'purpose' }), h('span', { class: 'mono-path' })),
            h('span', { class: 'tool-state' }));
    }

    function updateToolRow(element, rowView) {
        setData(element, 'found', String(rowView.found));
        setData(element.querySelector('.dot'), 'tone', rowView.found ? 'good' : 'bad');
        setText(element.querySelector('.tool-name'), rowView.label);
        setText(element.querySelector('.purpose'), rowView.purpose);
        setText(element.querySelector('.mono-path'), rowView.detail);
        setText(element.querySelector('.tool-state'), rowView.state);
    }

    return {
        update(state) {
            const platform = state.meta.platform;
            setText(folderPath, (state.preferences && state.preferences.libraryRoot) || (state.library && state.library.root) || '');
            const enabled = !!(state.preferences && state.preferences.launchAtSignIn);
            setAttr(signIn, 'aria-checked', String(enabled));
            setText(signInText, (SIGN_IN[platform] || SIGN_IN.linux) + ' Off unless you turn it on.');

            const tools = model.tools(state.tools);
            syncList(toolRows, tools.rows, (item) => item.id, toolRow, updateToolRow);
            show(installTools, tools.managed && !tools.ready);
            installTools.disabled = tools.working;
            show(toolsProgress, tools.working);
            toolsProgress.firstElementChild.style.setProperty('--fill', String(tools.progress));
            const hintKey = [tools.ready, tools.command, tools.note, tools.error].join('|');
            if (toolsHint.dataset.key !== hintKey) {
                toolsHint.dataset.key = hintKey;
                const parts = [];
                if (!tools.ready && tools.command) {
                    parts.push(h('p', { class: 'meta' }, 'Install them with:'),
                        h('div', { class: 'command' }, h('code', {}, tools.command),
                            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Copy the command', on: { click: () => ctx.copy(tools.command, 'Command copied') } }, icon('copy'))));
                }
                if (tools.note) parts.push(h('p', { class: 'meta', style: null }, tools.note));
                if (tools.error) parts.push(h('p', { class: 'meta' }, tools.error));
                toolsHint.replaceChildren(...parts);
            }

            const addresses = (state.status.network && state.status.network.addresses) || [];
            const port = (state.status.network && state.status.network.port) || 8080;
            syncList(addressList, addresses.length ? addresses : [{ address: 'No network connection', interface: '', primary: false }],
                (item) => item.address,
                () => h('li', {}),
                (element, item) => setText(element, item.address + (item.interface ? '  ·  ' + item.interface : '') + (item.primary ? '  ·  most likely the one the TV sees' : '')));
            setText(root.querySelector('#network-text'), `The TV finds this laptop by itself, and only looks on port ${port}. Type an address into the TV app only if it asks.`);
            setText(root.querySelector('#about-version'), 'Version ' + (state.meta.version || '') + (state.meta.demo ? ' · demo: ' + state.meta.demo : ''));
            setText(root.querySelector('#about-subtitle-page'), `In a browser on this laptop, http://127.0.0.1:${port}/subtitles/ sends an SRT too.`);
        }
    };
}
