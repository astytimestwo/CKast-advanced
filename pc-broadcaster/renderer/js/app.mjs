// The CKast window. Talks to the main process only through window.ckast
// (the preload bridge); in a plain browser, ?demo=<scenario> plugs in the
// demo engine instead.

import { h, hydrateIcons, setAttr, show } from './dom.mjs';
import { play, watchVisibility, viewTransition, EASE_EXIT, reducedMotion } from './motion.mjs';
import * as model from './model.mjs';
import { createShell } from './views/shell.mjs';
import { createTonight } from './views/tonight.mjs';
import { createLibrary } from './views/library.mjs';
import { createWifi } from './views/wifi.mjs';
import { createSettings } from './views/settings.mjs';
import { createMirror } from './views/mirror.mjs';
import { createBlocked } from './views/blocked.mjs';

const ROUTES = ['tonight', 'library', 'wifi', 'settings', 'mirror'];
const NEEDS_SERVICE = new Set(['tonight', 'wifi']);
const TOAST_MS = { good: 4500, info: 4500, bad: 8000 };

async function findBridge() {
    if (window.ckast) return window.ckast;
    const params = new URLSearchParams(location.search);
    if (params.has('demo')) {
        const { installDemoBridge } = await import('../demo/browserBridge.mjs');
        return installDemoBridge({ scenario: params.get('demo') || 'tour', platform: params.get('platform') || 'linux' });
    }
    return null;
}

function cleanError(error) {
    const text = String((error && error.message) || error || 'Something went wrong');
    return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

async function start() {
    hydrateIcons(document);
    const bridge = await findBridge();
    if (!bridge) {
        document.getElementById('views').replaceChildren(h('p', { class: 'fatal' }, 'This window couldn’t reach CKast. Quit CKast and open it again.'));
        return;
    }

    const initial = await bridge.getState();
    const state = {
        meta: initial.meta,
        status: initial.status,
        library: initial.library,
        tools: initial.tools,
        preferences: initial.preferences,
        ui: {
            route: 'tonight',
            libraryQuery: '',
            libraryFilter: 'all',
            manualSubtitle: null,
            lipSync: { mediaId: null, history: [], remembered: {} }
        }
    };

    // ------------------------------------------------------------ feedback

    const toasts = document.getElementById('toasts');
    const announcer = document.getElementById('announcer');

    function toast(message, tone = 'info') {
        const element = h('div', { class: 'toast' }, h('i', { class: 'dot', dataset: { tone: tone === 'bad' ? 'bad' : tone === 'good' ? 'good' : '' } }), h('span', {}, message));
        toasts.append(element);
        while (toasts.children.length > 3) toasts.firstElementChild.remove();
        play(element, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220 });
        setTimeout(() => {
            if (reducedMotion() || document.hidden) { element.remove(); return; }
            const fade = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: EASE_EXIT });
            fade.finished.then(() => element.remove()).catch(() => element.remove());
        }, TOAST_MS[tone] || TOAST_MS.info);
    }

    function announce(message) {
        announcer.textContent = '';
        setTimeout(() => { announcer.textContent = message; }, 30);
    }

    // ------------------------------------------------------------ context for views

    let renderQueued = false;
    const ctx = {
        bridge,
        getState: () => state,
        toast,
        announce,
        navigate: (route) => { location.hash = route; },
        async run(action, { success } = {}) {
            try {
                const result = await action();
                if (success) toast(success, 'good');
                return result === undefined ? true : result;
            } catch (error) {
                toast(cleanError(error), 'bad');
                return null;
            }
        },
        async copy(text, label = 'Copied') {
            if (!text) return;
            const done = await ctx.run(() => bridge.copyText(String(text)));
            if (done) toast(label, 'good');
        },
        setUi(patch) { Object.assign(state.ui, patch); scheduleRender(); },
        setLibrary(library) { state.library = library; scheduleRender(); },
        setTools(tools) { state.tools = tools; scheduleRender(); },
        setPreferences(preferences) { state.preferences = { ...state.preferences, ...preferences }; scheduleRender(); },
        mergePlayer(player) {
            if (player && typeof player === 'object') state.status = { ...state.status, player: { ...state.status.player, ...player } };
            scheduleRender();
        },
        mergeSubtitleDelay(seconds) {
            state.status = { ...state.status, subtitles: { ...(state.status.subtitles || {}), delaySeconds: seconds } };
            scheduleRender();
        },
        setManualSubtitle(manual) { state.ui.manualSubtitle = manual; scheduleRender(); },
        // Lip sync memory: every change during a movie can be undone, and the
        // last value set for a file can be restored if MPV reopens at 0.
        recordLipSync(fromMs, toMs) {
            const lip = state.ui.lipSync;
            lip.history = model.pushLipSyncHistory(lip.history, fromMs, toMs);
            const movie = state.status.tv && state.status.tv.movie;
            if (movie) {
                const key = movie.name.toLowerCase();
                if (toMs) lip.remembered[key] = toMs;
                else delete lip.remembered[key];
            }
        },
        popLipSync() {
            const lip = state.ui.lipSync;
            if (!lip.history.length) return null;
            const value = lip.history[lip.history.length - 1];
            lip.history = lip.history.slice(0, -1);
            const movie = state.status.tv && state.status.tv.movie;
            if (movie) {
                const key = movie.name.toLowerCase();
                if (value) lip.remembered[key] = value;
                else delete lip.remembered[key];
            }
            return value;
        }
    };

    // ------------------------------------------------------------ views

    const shell = createShell(ctx);
    const views = {
        tonight: createTonight(ctx),
        library: createLibrary(ctx),
        wifi: createWifi(ctx),
        settings: createSettings(ctx),
        mirror: createMirror(ctx)
    };
    const blocked = createBlocked(ctx);
    const sections = {
        tonight: document.getElementById('view-tonight'),
        library: document.getElementById('view-library'),
        wifi: document.getElementById('view-wifi'),
        settings: document.getElementById('view-settings'),
        mirror: document.getElementById('view-mirror'),
        blocked: document.getElementById('view-blocked')
    };
    hydrateIcons(document);

    function visibleSection() {
        const route = state.ui.route;
        if (NEEDS_SERVICE.has(route) && model.service(state.status).blocked) return 'blocked';
        return route;
    }

    function applyRoute() {
        const section = visibleSection();
        for (const [name, element] of Object.entries(sections)) show(element, name === section);
        for (const link of document.querySelectorAll('.nav-link')) setAttr(link, 'aria-current', link.dataset.route === state.ui.route ? 'page' : null);
    }

    function render() {
        renderQueued = false;
        shell.update(state);
        const section = visibleSection();
        if (sections[section].hidden) applyRoute();
        if (section === 'blocked') blocked.update(state);
        else views[section].update(state);
    }

    function scheduleRender() {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(render);
    }

    function setRoute(route) {
        let next = ROUTES.includes(route) ? route : 'tonight';
        if (next === 'mirror' && !(state.status.mirror && state.status.mirror.supported)) next = 'tonight';
        if (next === state.ui.route && !sections[visibleSection()].hidden) return;
        viewTransition(() => {
            state.ui.route = next;
            applyRoute();
            document.getElementById('scroller').scrollTop = 0;
            render();
        });
    }

    // ------------------------------------------------------------ live data

    function noteMovieChange() {
        const movie = state.status.tv && state.status.tv.movie;
        const mediaId = movie ? movie.mediaId : null;
        if (mediaId !== state.ui.lipSync.mediaId) {
            state.ui.lipSync = { ...state.ui.lipSync, mediaId, history: [] };
        }
    }

    bridge.onStatus((status) => {
        if (!status) return;
        state.status = status;
        noteMovieChange();
        scheduleRender();
    });
    bridge.onLibrary((library) => { if (library) { state.library = library; scheduleRender(); } });
    bridge.onTools((tools) => { if (tools) { state.tools = tools; scheduleRender(); } });

    // The clock and "tested 3 min ago" move on their own, once a second,
    // and only while the window is showing.
    let ticker = null;
    function startTicker() {
        if (ticker) return;
        ticker = setInterval(() => {
            if (state.ui.route === 'tonight') views.tonight.tick(Date.now());
            if (state.ui.route === 'wifi') views.wifi.tick(state);
        }, 1000);
    }
    watchVisibility((hidden) => {
        if (hidden) { clearInterval(ticker); ticker = null; }
        else { startTicker(); scheduleRender(); }
    });

    // ------------------------------------------------------------ keyboard

    const typing = (target) => target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    document.addEventListener('keydown', (event) => {
        const mod = event.ctrlKey || event.metaKey;
        if (mod && !event.altKey && /^Digit[1-5]$/.test(event.code)) {
            const route = ROUTES[Number(event.code.slice(5)) - 1];
            if (route) { event.preventDefault(); ctx.navigate(route); }
            return;
        }
        if (typing(event.target) || document.querySelector('dialog[open]')) return;
        if (event.key === '/' && !mod) {
            event.preventDefault();
            ctx.navigate('library');
            setTimeout(() => views.library.focusSearch(), 50);
            return;
        }
        if (state.ui.route !== 'tonight') return;
        if (!mod && (event.code === 'BracketLeft' || event.code === 'BracketRight')) {
            event.preventDefault();
            views.tonight.nudge(event.code === 'BracketLeft' ? -1 : 1, event.shiftKey);
        } else if (mod && !event.shiftKey && event.code === 'KeyZ') {
            event.preventDefault();
            views.tonight.undo();
        }
    });

    window.addEventListener('hashchange', () => setRoute(location.hash.slice(1)));

    // ------------------------------------------------------------ go

    noteMovieChange();
    state.ui.route = ROUTES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'tonight';
    if (state.ui.route === 'mirror' && !(state.status.mirror && state.status.mirror.supported)) state.ui.route = 'tonight';
    applyRoute();
    render();
    startTicker();
    document.documentElement.dataset.ready = 'true';
}

start().catch((error) => {
    document.getElementById('views').replaceChildren(h('p', { class: 'fatal' }, 'CKast couldn’t open this window: ' + cleanError(error)));
});
