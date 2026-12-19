// Desktop mirroring: Windows only (it records the screen through the Windows
// Desktop Duplication API). Hidden everywhere else.

import { h, icon, setText } from '../dom.mjs';

export function createMirror(ctx) {
    const root = document.getElementById('view-mirror');
    const state = h('p', { class: 'sound-state' }, h('i', { class: 'dot' }), h('span', {}, 'Not mirroring'));
    const start = h('button', { class: 'btn primary', type: 'button' }, icon('cast'), 'Start mirroring');
    const stop = h('button', { class: 'btn', type: 'button' }, icon('square', 'icon filled'), 'Stop');
    const latency = h('input', { class: 'field', type: 'number', min: '0.5', max: '10', step: '0.1', value: '2.5', 'aria-label': 'Target delay in seconds' });
    const apply = h('button', { class: 'btn', type: 'button' }, 'Apply');
    root.append(
        h('div', { class: 'page-head' }, h('div', {},
            h('h1', { class: 'page-title', id: 'mirror-heading' }, 'Mirroring'),
            h('p', { class: 'lede' }, 'Shows this whole screen on the TV, for slides or anything outside your movie folder. Movies look and sound better from the Library.'))),
        h('section', { class: 'panel mirror-card', 'aria-label': 'Mirroring' },
            state,
            h('div', { class: 'mirror-row' }, start, stop),
            h('div', {},
                h('h2', { class: 'section-title' }, 'Delay on the TV'),
                h('p', { class: 'panel-note' }, 'A steady buffer on the TV. Longer is smoother, shorter is closer to live.')),
            h('div', { class: 'mirror-row' }, latency, h('span', { class: 'meta' }, 'seconds'), apply)));

    start.addEventListener('click', () => ctx.run(() => ctx.bridge.mirror.start(), { success: 'Mirroring started' }));
    stop.addEventListener('click', () => ctx.run(() => ctx.bridge.mirror.stop(), { success: 'Mirroring stopped' }));
    apply.addEventListener('click', () => ctx.run(() => ctx.bridge.mirror.setLatency(Number(latency.value)), { success: 'Delay updated' }));

    return {
        update(appState) {
            const mirror = appState.status.mirror || {};
            const running = !!mirror.running;
            setText(state.querySelector('span'), running ? 'Mirroring this screen to the TV' : 'Not mirroring');
            state.querySelector('.dot').dataset.tone = running ? 'lamp' : '';
            start.disabled = running;
            stop.disabled = !running;
            if (document.activeElement !== latency && Number.isFinite(mirror.targetSeconds)) latency.value = String(mirror.targetSeconds);
        }
    };
}
