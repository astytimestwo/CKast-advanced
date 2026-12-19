// The TV service could not start: port 8080 is taken (usually by
// ./start-advanced.sh in a terminal) or something else failed. Say so
// plainly and offer to try again.

import { h, icon, setText, show } from '../dom.mjs';
import * as model from '../model.mjs';

export function createBlocked(ctx) {
    const root = document.getElementById('view-blocked');
    const title = h('h1', { id: 'blocked-heading' });
    const body = h('p', {});
    const hint = h('p', { class: 'meta' });
    const retry = h('button', { class: 'btn primary large', type: 'button' }, icon('refresh-cw'), 'Try again');
    const busy = h('span', { class: 'meta', hidden: true }, 'Trying…');
    root.append(h('div', { class: 'blocked' }, h('div', { class: 'blocked-card' },
        icon('terminal'), title, body, hint, h('div', { class: 'blocked-actions' }, retry, busy))));

    retry.addEventListener('click', async () => {
        retry.disabled = true;
        show(busy, true);
        try {
            const service = await ctx.run(() => ctx.bridge.service.retry());
            if (service && service.state === 'running') ctx.toast('CKast is listening for the TV again', 'good');
            else if (service) ctx.toast('Port ' + (service.port || 8080) + ' is still in use', 'bad');
        } finally {
            retry.disabled = false;
            show(busy, false);
        }
    });

    return {
        update(state) {
            const view = model.service(state.status);
            if (!view.blocked) return;
            setText(title, view.title);
            setText(body, view.body);
            const platform = state.meta.platform;
            let tip = '';
            if (view.kind === 'terminal') tip = 'Closing that terminal window stops it too.';
            else if (view.kind === 'other' && platform === 'linux') tip = `To see which program it is, run: ss -ltnp 'sport = :${view.port}'`;
            else if (view.kind === 'other' && platform === 'win32') tip = `To see which program it is, run: netstat -ano | findstr :${view.port}`;
            setText(hint, tip);
            show(hint, !!tip);
        },
        focus() {
            retry.focus();
        }
    };
}
