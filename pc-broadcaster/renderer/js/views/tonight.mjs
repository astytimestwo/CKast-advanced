// Tonight: what the TV is playing, whether the laptop has its sound, the film
// strip, lip sync, subtitles and the laptop sound. The screen people glance
// at during the movie.

import { h, icon, setText, setAttr, setData, show, syncList, clear } from '../dom.mjs';
import { play, tweenNumber, reducedMotion, EASE } from '../motion.mjs';
import { createGate } from '../gate.mjs';
import * as model from '../model.mjs';
import * as format from '../format.mjs';

function heroSignature(playing, connection, status) {
    if (playing.phase === 'movie' || playing.phase === 'reconnecting') {
        return [playing.phase, playing.title, playing.year, playing.fileName].join('|');
    }
    const addresses = (status.network && status.network.addresses || []).map((entry) => entry.address).join(',');
    return [playing.phase, connection.key, addresses].join('|');
}

export function createTonight(ctx) {
    const root = document.getElementById('view-tonight');
    const banner = h('div', { class: 'banner', hidden: true });
    const hero = h('header', { class: 'hero' });
    const matchCallout = h('div', { class: 'callout', hidden: true });
    const gate = createGate();

    // Lip sync ---------------------------------------------------------
    const lipValue = h('div', { class: 'lipsync-value figure', 'aria-hidden': 'true' }, '0 ms');
    const lipLabel = h('p', { class: 'lipsync-label' });
    const lipLive = h('p', { class: 'sr-only', 'aria-live': 'polite' });
    const earlier = h('button', { class: 'btn large', type: 'button', title: 'Sound earlier by 10 ms ([ key, Shift for 50 ms)' },
        icon('chevron-left'), h('span', {}, 'Earlier'), h('kbd', {}, '['));
    const later = h('button', { class: 'btn large', type: 'button', title: 'Sound later by 10 ms (] key, Shift for 50 ms)' },
        h('span', {}, 'Later'), icon('chevron-right'), h('kbd', {}, ']'));
    const undo = h('button', { class: 'btn quiet', type: 'button' }, icon('undo-2'), h('span', {}, 'Undo'));
    const zero = h('button', { class: 'btn quiet', type: 'button' }, icon('rotate-ccw'), 'Back to 0');
    const restoreText = h('span', {});
    const restoreButton = h('button', { class: 'btn primary', type: 'button' }, 'Restore');
    const restore = h('div', { class: 'restore', hidden: true }, restoreText, restoreButton);
    const lipNote = h('p', { class: 'panel-note' });
    const lipControls = h('div', { class: 'lipsync-body' },
        lipValue, lipLabel,
        h('div', { class: 'lipsync-controls' }, earlier, later),
        h('div', { class: 'lipsync-undo' }, undo, zero, h('span', { class: 'meta' }, 'Shift moves 50 ms')),
        restore,
        h('p', { class: 'lipsync-hint' }, 'Lips move before you hear the words? Press Earlier. Words come first? Press Later. CKast already plays the sound 6 ms late for your speakers; this adds to it.'));
    const lipPanel = h('section', { class: 'panel lipsync', 'aria-labelledby': 'lipsync-title' },
        h('div', { class: 'panel-head' }, h('h2', { class: 'section-title', id: 'lipsync-title' }, 'Lip sync')),
        lipControls, lipLive, lipNote);

    // Laptop sound -----------------------------------------------------
    const soundDot = h('i', { class: 'dot' });
    const soundState = h('span', {});
    const meter = h('div', { class: 'volume-meter', 'aria-hidden': 'true' }, Array.from({ length: 20 }, () => h('i')));
    const volumeValue = h('span', { class: 'volume-value figure' }, '0');
    const volumeMeta = h('span', { class: 'meta' }, 'Follows the TV remote');
    const trackSelect = h('select', { class: 'field select', id: 'audio-track' });
    const stop = h('button', { class: 'btn quiet', type: 'button', title: 'Stop the sound on this laptop' }, icon('square', 'icon filled'), 'Stop');
    const soundPanel = h('section', { class: 'panel sound', 'aria-labelledby': 'sound-title' },
        h('div', { class: 'sound-main' },
            h('h2', { class: 'section-title', id: 'sound-title' }, 'Laptop sound'),
            h('p', { class: 'sound-state' }, soundDot, soundState)),
        h('div', { class: 'volume' }, h('div', { class: 'volume-head' }, h('span', { class: 'meta' }, 'Volume'), volumeValue), meter, volumeMeta),
        h('div', { class: 'track-select' }, h('label', { for: 'audio-track', class: 'meta' }, 'Audio track'), trackSelect),
        stop);

    // Subtitles --------------------------------------------------------
    const tracks = h('ul', { class: 'tracks', 'aria-label': 'Subtitle tracks' });
    const subsEnds = h('div', { class: 'subs-ends', 'aria-hidden': 'true' },
        h('span', {}, icon('laptop'), 'This laptop'), h('span', {}, 'TV subtitle menu', icon('tv')));
    const subsMessageText = h('div', {});
    const subsMessage = h('div', { class: 'callout subs-message', hidden: true }, icon('captions'), subsMessageText);
    const sendButton = h('button', { class: 'btn', type: 'button' }, icon('file-text'), 'Send an SRT…');
    const sent = h('p', { class: 'subs-sent' });
    const delayField = h('input', { class: 'field', type: 'text', inputmode: 'decimal', 'aria-label': 'Subtitle delay in seconds', autocomplete: 'off', spellcheck: 'false' });
    const delayMinus = h('button', { class: 'btn', type: 'button', 'aria-label': 'Subtitles 0.1 seconds earlier' }, '−0.1');
    const delayPlus = h('button', { class: 'btn', type: 'button', 'aria-label': 'Subtitles 0.1 seconds later' }, '+0.1');
    const delayReset = h('button', { class: 'btn quiet', type: 'button' }, 'Reset');
    const subsPanel = h('section', { class: 'panel subtitles', 'aria-labelledby': 'subs-title' },
        h('div', { class: 'panel-head' }, h('h2', { class: 'section-title', id: 'subs-title' }, 'Subtitles on the TV'), h('span', { class: 'meta' }, 'English and Hindi')),
        h('p', { class: 'panel-note' }, 'The laptop sends English and Hindi to the TV’s subtitle menu by itself.'),
        subsEnds, tracks, subsMessage,
        h('div', { class: 'subs-tools' },
            h('div', {}, sendButton, sent),
            h('div', { class: 'delay' },
                h('span', { class: 'delay-label' }, 'Timing · positive shows them later'),
                h('div', { class: 'delay-row' }, delayMinus, delayField, delayPlus, delayReset))));

    const grid = h('div', { class: 'tonight-grid' }, lipPanel, subsPanel, soundPanel);

    // Before the movie: how the evening goes, in three lines.
    const guide = h('ol', { class: 'guide', 'aria-label': 'How it works' },
        h('li', {}, h('span', { class: 'guide-n' }, '1'), h('div', {}, h('strong', {}, 'Pick a movie on the TV'),
            h('p', {}, 'Play it from a USB drive, or choose Laptop to stream it from your movie folder.'))),
        h('li', {}, h('span', { class: 'guide-n' }, '2'), h('div', {}, h('strong', {}, 'The laptop plays its sound'),
            h('p', {}, 'It opens the same file from your movie folder and follows the TV’s play, pause and seek.'))),
        h('li', {}, h('span', { class: 'guide-n' }, '3'), h('div', {}, h('strong', {}, 'Fine-tune it here'),
            h('p', {}, 'Lip sync, the audio track and subtitles are on this screen while the movie plays.'))));

    root.append(banner, hero, matchCallout, gate.element, grid, guide);

    let signature = '';
    let shownMs = null;
    let cancelTween = () => {};
    let delayBusy = false;
    let lastState = null;
    const trackStates = new Map();

    // ------------------------------------------------------------ hero

    function renderHero(state, playing, connection) {
        const status = state.status;
        clear(hero);
        if (playing.phase === 'movie' || playing.phase === 'reconnecting') {
            const chip = h('span', { class: 'state-chip' }, h('i', { class: 'dot', dataset: { tone: 'lamp' } }), h('span', { class: 'state-text' }));
            const titleRow = h('div', { class: 'hero-title-row' },
                h('h1', { class: 'film-title hero-title', id: 'tonight-heading' }, playing.title),
                playing.year ? h('span', { class: 'hero-year' }, playing.year) : null);
            const file = h('p', { class: 'hero-file' }, h('span', { class: 'match-icon' }), h('span', { class: 'match-text' }), h('span', { class: 'meta' }, '·'), h('span', { class: 'file-name' }, playing.fileName));
            hero.append(h('p', { class: 'hero-eyebrow' }, h('span', {}, playing.phase === 'reconnecting' ? 'Last on the TV' : 'Now on the TV'), chip), titleRow, file);
            return;
        }
        if (playing.phase === 'offline') {
            hero.append(h('h1', { class: 'sr-only', id: 'tonight-heading' }, 'Tonight'));
            return;
        }
        const address = model.primaryAddress(status);
        const others = (status.network && status.network.addresses || []).filter((entry) => !entry.primary);
        if (playing.phase === 'idle') {
            const counts = model.libraryCards(state.library).counts;
            const openLibrary = h('button', { class: 'btn quiet', type: 'button', on: { click: () => ctx.navigate('library') } }, 'Open the library', icon('arrow-right'));
            hero.append(
                h('p', { class: 'hero-eyebrow' }, h('span', {}, 'Tonight'), h('span', { class: 'state-chip' }, h('i', { class: 'dot', dataset: { tone: 'good' } }), 'TV connected')),
                h('h1', { class: 'film-title', id: 'tonight-heading' }, 'Pick a movie on the TV'),
                h('p', { class: 'hero-body' }, 'Choose Laptop on the TV to stream from your movie folder, or play one from a USB drive. Either way the sound comes from this laptop.'),
                counts.all ? h('p', { class: 'facts' },
                    h('span', {}, h('strong', {}, format.plural(counts.all, 'movie', 'movies')), ' in your folder'),
                    h('span', {}, h('strong', {}, String(counts.stream)), ' stream over Wi-Fi'),
                    counts.usb ? h('span', {}, h('strong', {}, String(counts.usb)), ' play from USB') : null,
                    openLibrary) : null);
            return;
        }
        const waitingTitle = playing.phase === 'reconnecting' ? 'Reconnecting to the TV' : 'Waiting for the TV';
        const body = playing.phase === 'reconnecting'
            ? 'The TV dropped off the Wi-Fi a moment ago. It usually comes back within seconds.'
            : 'Turn on the TV and open CKast. It finds this laptop on your home Wi-Fi by itself.';
        const copy = h('button', { class: 'btn', type: 'button', disabled: !address, on: { click: () => ctx.copy(address, 'Address copied') } }, icon('copy'), 'Copy');
        hero.append(
            h('p', { class: 'hero-eyebrow' }, h('span', {}, 'Tonight')),
            h('h1', { class: 'film-title', id: 'tonight-heading' }, waitingTitle),
            h('p', { class: 'hero-body' }, body),
            h('div', { class: 'address-card' },
                h('span', { class: 'meta' }, 'If the TV asks for this laptop’s address'),
                h('span', { class: 'address-value figure' }, address || 'No network'),
                h('span', { class: 'address-others' },
                    (others.length ? 'Also ' + others.map((entry) => entry.address).join(', ') + ' · ' : '') + 'port ' + ((status.network && status.network.port) || 8080)),
                copy));
    }

    function updateHero(state, playing) {
        if (playing.phase !== 'movie' && playing.phase !== 'reconnecting') return;
        const chipText = hero.querySelector('.state-text');
        if (chipText) setText(chipText, playing.phase === 'reconnecting' ? 'Reconnecting' : playing.stateLabel);
        const dot = hero.querySelector('.state-chip .dot');
        if (dot) setData(dot, 'tone', playing.phase === 'reconnecting' ? '' : playing.state === 'playing' ? 'lamp' : '');
        const match = playing.match || { state: 'pending', title: '' };
        const file = hero.querySelector('.hero-file');
        if (file && file.dataset.state !== match.state) {
            file.dataset.state = match.state;
            const slot = file.querySelector('.match-icon');
            slot.replaceChildren(icon(match.state === 'found' ? 'check' : match.state === 'pending' ? 'scan-search' : 'circle-alert'));
        }
        if (file) setText(file.querySelector('.match-text'), match.title);
    }

    function renderMatchCallout(state, playing) {
        const match = playing.match;
        const tools = model.tools(state.tools);
        // A missing MPV is already explained by the banner above.
        const visible = (playing.phase === 'movie' || playing.phase === 'reconnecting') && match &&
            ['missing', 'ambiguous', 'failed'].includes(match.state) && !(match.state === 'failed' && tools.soundBlocked);
        show(matchCallout, !!visible);
        if (!visible) { matchCallout.dataset.key = ''; return; }
        const key = match.state + '|' + match.detail + '|' + tools.soundBlocked;
        if (matchCallout.dataset.key === key) return;
        matchCallout.dataset.key = key;
        matchCallout.dataset.tone = match.state === 'failed' ? 'bad' : 'lamp';
        const actions = h('div', { class: 'callout-actions' });
        let title = match.title;
        let text = match.detail;
        if (match.state === 'failed' && tools.soundBlocked) {
            title = 'MPV isn’t installed on this laptop';
            text = 'CKast plays the movie’s sound with MPV. Install it, then press play on the TV.';
            if (tools.command) actions.append(commandBox(tools.command));
            actions.append(h('button', { class: 'btn', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.tools.check(), { success: 'Checked again' }) } }, icon('refresh-cw'), 'Check again'));
        } else if (match.state === 'missing' || match.state === 'ambiguous') {
            actions.append(
                h('button', { class: 'btn', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.library.openRoot()) } }, icon('folder-open'), 'Open movie folder'),
                h('button', { class: 'btn quiet', type: 'button', on: { click: () => ctx.copy(playing.fileName, 'File name copied') } }, icon('copy'), 'Copy file name'));
            if (match.candidates && match.candidates.length) {
                text = h('span', {}, match.detail, h('ul', { class: 'help-list candidates' }, match.candidates.map((file) => h('li', { class: 'mono-path' }, file))));
            }
        }
        matchCallout.replaceChildren(icon(match.state === 'failed' ? 'triangle-alert' : 'info'), h('div', {}, h('strong', {}, title), text, actions.children.length ? actions : null));
    }

    function commandBox(command) {
        return h('div', { class: 'command' }, h('code', {}, command),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Copy the command', on: { click: () => ctx.copy(command, 'Command copied') } }, icon('copy')));
    }

    function renderManagedBanner(tools) {
        // Windows: CKast downloads its own checked MPV and FFmpeg, once.
        const key = 'managed|' + tools.working + '|' + Math.round(tools.progress * 100) + '|' + (tools.error || '');
        if (banner.dataset.key === key) return;
        banner.dataset.key = key;
        const install = h('button', { class: 'btn primary', type: 'button', disabled: tools.working, on: { click: () => ctx.run(() => ctx.bridge.tools.install(), { success: 'Playback tools are ready' }).then((next) => { if (next && next.items) ctx.setTools(next); }) } },
            tools.working ? 'Installing ' + Math.round(tools.progress * 100) + '%' : 'Install playback tools');
        banner.replaceChildren(h('div', { class: 'callout', dataset: { tone: 'lamp' } }, icon('triangle-alert'), h('div', {},
            h('strong', {}, 'CKast needs MPV and FFmpeg once'),
            'They play the movie’s sound and read movies and subtitles. CKast downloads checked copies from their publishers; no admin rights needed.',
            tools.error ? h('p', { class: 'meta' }, tools.error) : null,
            h('div', { class: 'callout-actions' }, install))));
    }

    function renderBanner(state) {
        const tools = model.tools(state.tools);
        const visible = (tools.soundBlocked || tools.libraryBlocked) && (!state.tools.managed || !tools.ready);
        show(banner, visible);
        if (!visible) return;
        if (state.tools.managed) { renderManagedBanner(tools); return; }
        const key = tools.missingLabels.join(',') + tools.command;
        if (banner.dataset.key === key) return;
        banner.dataset.key = key;
        banner.replaceChildren(h('div', { class: 'callout', dataset: { tone: 'lamp' } }, icon('triangle-alert'), h('div', {},
            h('strong', {}, 'This laptop is missing ' + model.joinList(tools.missingLabels)),
            model.missingToolsSentence(tools),
            h('div', { class: 'callout-actions' },
                tools.command ? commandBox(tools.command) : null,
                h('button', { class: 'btn', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.tools.check()).then((next) => { if (next) { ctx.setTools(next); ctx.toast(next.ready ? 'All playback tools found' : 'Still missing ' + model.joinList(model.tools(next).missingLabels), next.ready ? 'good' : 'bad'); } }) } }, icon('refresh-cw'), 'Check again'),
                h('button', { class: 'btn quiet', type: 'button', on: { click: () => ctx.navigate('settings') } }, 'Playback tools', icon('arrow-right'))))));
    }

    // ------------------------------------------------------------ lip sync

    function lipSyncState(state) {
        const ui = state.ui.lipSync;
        const player = state.status.player || {};
        return { ui, player, sync: model.lipSync(player.audioDelay) };
    }

    function renderLipSync(state, playing) {
        const { ui, player, sync } = lipSyncState(state);
        const active = !!player.loaded;
        lipPanel.dataset.direction = sync.direction;
        setData(lipPanel, 'active', String(active));
        if (!active) {
            cancelTween();
            shownMs = null;
            setText(lipValue, '—');
        } else if (shownMs === null) {
            shownMs = sync.ms;
            setText(lipValue, sync.value);
        } else if (sync.ms !== shownMs) {
            cancelTween();
            const from = shownMs;
            shownMs = sync.ms;
            cancelTween = tweenNumber(from, sync.ms, { duration: 180, onUpdate: (value) => setText(lipValue, format.signedMs(value)) });
            setText(lipLive, sync.label);
        }
        setText(lipLabel, active ? sync.label + (sync.framesLabel ? ' · ' + sync.framesLabel : '') : '');
        show(lipControls, active);
        earlier.disabled = !active;
        later.disabled = !active;
        undo.disabled = !active || !ui.history.length;
        zero.disabled = !active || sync.ms === 0;
        const remembered = ui.remembered && playing.fileName && ui.remembered[playing.fileName.toLowerCase()];
        const offer = active && sync.ms === 0 && !!remembered;
        show(restore, !!offer);
        if (offer) {
            setText(restoreText, 'Lip sync went back to 0 when the movie reopened');
            setText(restoreButton, 'Restore ' + format.signedMs(remembered));
            restoreButton.onclick = () => setLipSync(remembered);
        }
        setText(lipNote, active ? '' : 'Lip sync is here once this laptop plays the movie’s sound.');
    }

    async function setLipSync(ms) {
        const state = ctx.getState();
        const current = model.lipSync(state.status.player.audioDelay).ms;
        ctx.recordLipSync(current, ms);
        const result = await ctx.run(() => ctx.bridge.player.setAudioDelay(ms / 1000));
        if (result) ctx.mergePlayer(result);
    }

    async function nudge(direction, big) {
        const state = ctx.getState();
        if (!state.status.player || !state.status.player.loaded) return;
        const step = (big ? model.LIP_SYNC_BIG_STEP_MS : model.LIP_SYNC_STEP_MS) * direction;
        const current = model.lipSync(state.status.player.audioDelay).ms;
        ctx.recordLipSync(current, current + step);
        const result = await ctx.run(() => ctx.bridge.player.nudgeAudioDelay(step / 1000));
        if (result) ctx.mergePlayer(result);
    }

    async function undoLipSync() {
        const value = ctx.popLipSync();
        if (value === null) return;
        const result = await ctx.run(() => ctx.bridge.player.setAudioDelay(value / 1000));
        if (result) ctx.mergePlayer(result);
    }

    earlier.addEventListener('click', (event) => nudge(-1, event.shiftKey));
    later.addEventListener('click', (event) => nudge(1, event.shiftKey));
    undo.addEventListener('click', undoLipSync);
    zero.addEventListener('click', () => setLipSync(0));

    // ------------------------------------------------------------ sound

    function renderSound(state) {
        const view = model.sound(state.status);
        soundPanel.dataset.state = view.state;
        soundPanel.dataset.muted = String(view.muted);
        setData(soundDot, 'tone', view.state === 'playing' ? 'lamp' : view.state === 'idle' ? '' : 'good');
        setText(soundState, view.label);
        const lit = Math.round(view.volume / 5);
        Array.from(meter.children).forEach((bar, index) => setAttr(bar, 'data-on', index < lit));
        setText(volumeValue, view.muted ? 'Muted' : String(view.volume));
        setText(volumeMeta, view.muted ? 'Muted on the TV remote' : 'Follows the TV remote');
        stop.disabled = !view.canStop;
        const options = view.tracks.length ? view.tracks : [{ id: '', label: view.state === 'idle' ? 'No movie on the laptop' : 'Default', selected: true }];
        const signatureTracks = options.map((track) => track.id + ':' + track.label).join('|');
        if (trackSelect.dataset.signature !== signatureTracks) {
            trackSelect.dataset.signature = signatureTracks;
            trackSelect.replaceChildren(...options.map((track) => h('option', { value: String(track.id) }, track.label)));
        }
        if (document.activeElement !== trackSelect) trackSelect.value = String(view.selectedId === null || view.selectedId === undefined ? (options[0].id) : view.selectedId);
        trackSelect.disabled = view.tracks.length < 2;
    }

    trackSelect.addEventListener('change', async () => {
        const id = Number(trackSelect.value);
        if (!Number.isInteger(id)) return;
        const result = await ctx.run(() => ctx.bridge.player.setAudioTrack(id), { success: 'Audio track changed' });
        if (result) ctx.mergePlayer(result);
    });
    stop.addEventListener('click', () => ctx.run(() => ctx.bridge.player.stop(), {
        success: 'Laptop sound stopped. Pause and play on the TV to bring it back.'
    }));

    // ------------------------------------------------------------ subtitles

    function trackRow() {
        const dot = h('i', { class: 'track-dot' });
        return h('li', { class: 'track' },
            h('span', { class: 'track-label' }),
            h('span', { class: 'track-wire', 'aria-hidden': 'true' }, dot),
            h('span', { class: 'track-state' }));
    }

    function travel(row, landing) {
        const wire = row.querySelector('.track-wire');
        const dot = row.querySelector('.track-dot');
        if (row._travel) { row._travel.cancel(); row._travel = null; }
        if (reducedMotion()) return;
        const distance = Math.max(0, wire.clientWidth - 14);
        if (landing) {
            dot.style.opacity = '1';
            const run = dot.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${distance}px)`, opacity: 1 }, { transform: `translateX(${distance}px)`, opacity: 0 }],
                { duration: 520, easing: EASE });
            run.finished.then(() => { dot.style.opacity = ''; }).catch(() => {});
            play(row.querySelector('.track-state .icon'), [{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, delay: 380 });
            return;
        }
        row._travel = dot.animate([
            { transform: 'translateX(0)', opacity: 0 },
            { transform: 'translateX(0)', opacity: 1, offset: 0.12 },
            { transform: `translateX(${distance}px)`, opacity: 1, offset: 0.86 },
            { transform: `translateX(${distance}px)`, opacity: 0 }
        ], { duration: 1300, iterations: Infinity, easing: 'ease-in-out' });
    }

    function updateTrack(row, track) {
        const previous = trackStates.get(track.key);
        setData(row, 'state', track.state);
        setData(row, 'stage', track.stage);
        setText(row.querySelector('.track-label'), track.label);
        const stateEl = row.querySelector('.track-state');
        if (stateEl.dataset.state !== track.state) {
            stateEl.dataset.state = track.state;
            stateEl.replaceChildren(...[
                track.state === 'loaded' ? icon('check') : track.state === 'failed' ? icon('circle-alert') : null,
                h('span', {}, track.stateLabel)
            ].filter(Boolean));
        }
        setAttr(row, 'title', track.error ? track.error : track.cueCount ? format.plural(track.cueCount, 'subtitle', 'subtitles') : null);
        const moving = track.state === 'sending' || track.state === 'waiting';
        if (previous !== track.state) {
            if (moving) travel(row, false);
            else if (track.state === 'loaded' && previous && previous !== 'loaded') {
                travel(row, true);
                ctx.announce(track.label + ' subtitles are on the TV');
            } else {
                if (row._travel) { row._travel.cancel(); row._travel = null; }
                if (track.state === 'failed' && previous) ctx.announce(track.label + ' subtitles didn’t load');
            }
            trackStates.set(track.key, track.state);
        }
    }

    function renderSubtitles(state) {
        const view = model.subtitles(state.status, state.ui.manualSubtitle, state.tools);
        syncList(tracks, view.tracks, (track) => track.key, trackRow, updateTrack, (row) => {
            if (row._travel) row._travel.cancel();
            trackStates.delete(row.dataset.key);
        });
        show(subsEnds, view.tracks.length > 0);
        show(tracks, view.tracks.length > 0);
        const showMessage = view.mode !== 'tracks' && !!view.message;
        show(subsMessage, showMessage);
        if (showMessage) {
            setData(subsMessage, 'tone', view.mode === 'picture-only' || view.mode === 'failed' ? 'lamp' : '');
            setText(subsMessageText, view.message);
        }
        sendButton.disabled = !view.canSend;
        const delay = view.delay;
        delayMinus.disabled = delayPlus.disabled = delayReset.disabled = delayField.disabled = !delay.available || delayBusy;
        if (document.activeElement !== delayField) delayField.value = delay.available ? format.signedSeconds(delay.seconds).replace(' s', '') : '';
        const manual = state.ui.manualSubtitle;
        setText(sent, manual && state.status.tv.movie && manual.mediaId === state.status.tv.movie.mediaId
            ? `Sent ${manual.name} · ${format.plural(manual.cueCount, 'subtitle', 'subtitles')}`
            : view.canSend ? 'Shows up as “PC: file name” in the TV’s subtitle menu' : '');
    }

    async function applyDelay(value) {
        if (value === null) { ctx.toast('Enter a delay between −60 and 60 seconds', 'bad'); return; }
        delayBusy = true;
        renderSubtitles(ctx.getState());
        try {
            const result = await ctx.run(() => ctx.bridge.subtitles.setDelay(value));
            if (result && Number.isFinite(result.delaySeconds)) {
                ctx.mergeSubtitleDelay(result.delaySeconds);
                ctx.announce('Subtitle delay ' + format.signedSeconds(result.delaySeconds));
            }
        } finally {
            delayBusy = false;
            renderSubtitles(ctx.getState());
        }
    }

    const currentDelay = () => Number((ctx.getState().status.subtitles || {}).delaySeconds) || 0;
    delayMinus.addEventListener('click', () => applyDelay(model.nextSubtitleDelay(currentDelay(), -model.SUBTITLE_STEP_SECONDS)));
    delayPlus.addEventListener('click', () => applyDelay(model.nextSubtitleDelay(currentDelay(), model.SUBTITLE_STEP_SECONDS)));
    delayReset.addEventListener('click', () => applyDelay(0));
    delayField.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); applyDelay(model.parseSubtitleDelay(delayField.value)); }
        if (event.key === 'Escape') { delayField.value = format.signedSeconds(currentDelay()).replace(' s', ''); delayField.blur(); }
    });
    sendButton.addEventListener('click', async () => {
        sendButton.setAttribute('aria-busy', 'true');
        try {
            const result = await ctx.run(() => ctx.bridge.subtitles.sendFile());
            if (result && !result.canceled && result.name) {
                const movie = ctx.getState().status.tv.movie;
                ctx.setManualSubtitle({ name: result.name, cueCount: result.cueCount, mediaId: movie ? movie.mediaId : null });
                ctx.toast(`${result.name} is on the TV · ${format.plural(result.cueCount, 'subtitle', 'subtitles')}`, 'good');
            }
        } finally {
            sendButton.removeAttribute('aria-busy');
        }
    });

    // ------------------------------------------------------------ frame

    function renderTimeline(playing) {
        if (playing.phase === 'movie' || playing.phase === 'reconnecting') {
            gate.setTime(format.clock(playing.position), playing.duration ? format.clock(playing.duration) : '', playing.progress);
        } else {
            gate.setTime(playing.phase === 'idle' ? 'Ready for a movie' : playing.phase === 'offline' ? 'Stopped' : 'No movie yet', '', null);
        }
    }

    return {
        update(state, now = Date.now()) {
            lastState = state;
            const status = state.status;
            const playing = model.nowPlaying(status, now);
            const connection = model.connection(status);
            const next = heroSignature(playing, connection, status);
            if (next !== signature) {
                signature = next;
                renderHero(state, playing, connection);
                if (!reducedMotion()) play(hero, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 320 });
            }
            updateHero(state, playing);
            renderBanner(state);
            renderMatchCallout(state, playing);
            const gateView = model.gate(status, now);
            gate.update(gateView);
            renderTimeline(playing);
            const hasMovie = playing.phase === 'movie' || playing.phase === 'reconnecting';
            show(grid, hasMovie);
            const lipActive = !!(status.player && status.player.loaded);
            setData(grid, 'lip', lipActive ? 'on' : 'off');
            show(lipPanel, lipActive);
            show(guide, playing.phase === 'waiting' || playing.phase === 'idle');
            if (hasMovie) {
                renderLipSync(state, playing);
                renderSound(state);
                renderSubtitles(state);
            }
        },
        // Called every second while visible: the position moves on its own.
        tick(now = Date.now()) {
            if (!lastState) return;
            const playing = model.nowPlaying(lastState.status, now);
            renderTimeline(playing);
        },
        nudge,
        undo: undoLipSync
    };
}
