// The sidebar: sections and the booth card with the TV link and this
// laptop's address, always in view.

import { setText, setData, show, setAttr } from '../dom.mjs';
import { play } from '../motion.mjs';
import * as model from '../model.mjs';

export function createShell(ctx) {
    const lamp = document.getElementById('booth-lamp');
    const strike = document.getElementById('booth-strike');
    const title = document.getElementById('booth-title');
    const detail = document.getElementById('booth-detail');
    const address = document.getElementById('booth-address');
    const port = document.getElementById('booth-port');
    const copy = document.getElementById('booth-copy');
    const live = document.getElementById('nav-live');
    const libraryCount = document.getElementById('nav-library-count');
    const settingsAlert = document.getElementById('nav-settings-alert');
    const mirrorLink = document.getElementById('nav-mirror');
    const demo = document.getElementById('brand-demo');
    let previousKey = null;

    copy.addEventListener('click', () => {
        const value = address.textContent;
        if (value && value !== '—') ctx.copy(value, 'Address copied');
    });

    return {
        update(state) {
            const connection = model.connection(state.status);
            if (connection.key !== previousKey) {
                // The lamp strikes when the TV arrives: one short flare, never a loop.
                if (connection.key === 'connected' && previousKey !== null) {
                    play(lamp, [{ transform: 'scale(0.4)' }, { transform: 'scale(1)' }], { duration: 260 });
                    play(strike, [{ opacity: 0.9, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(2.6)' }], { duration: 640 });
                }
                if (previousKey !== null) ctx.announce(connection.title);
                previousKey = connection.key;
            }
            setData(lamp, 'state', connection.key);
            setText(title, connection.title);
            setText(detail, connection.detail);
            const primary = model.primaryAddress(state.status);
            setText(address, primary || '—');
            copy.disabled = !primary;
            const network = state.status.network || {};
            setText(port, 'Port ' + (network.port || 8080) + ((state.status.service || {}).state === 'running' ? ' · listening' : ''));
            const playing = model.nowPlaying(state.status);
            show(live, playing.phase === 'movie' && playing.state === 'playing');
            const counts = model.libraryCards(state.library).counts;
            setText(libraryCount, counts.all ? String(counts.all) : '');
            const tools = model.tools(state.tools);
            show(settingsAlert, !tools.ready);
            setAttr(settingsAlert, 'title', tools.ready ? null : 'Missing ' + model.joinList(tools.missingLabels));
            show(mirrorLink, !!(state.status.mirror && state.status.mirror.supported));
            show(demo, !!state.meta.demo);
            document.documentElement.dataset.platform = state.meta.platform || 'linux';
        }
    };
}
