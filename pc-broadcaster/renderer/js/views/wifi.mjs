// Wi-Fi check: the TV's browser runs the test against this laptop and the
// result shows up here in plain words.

import { h, icon, setText, show, setData } from '../dom.mjs';
import { tweenNumber } from '../motion.mjs';
import * as model from '../model.mjs';
import * as format from '../format.mjs';

export function createWifi(ctx) {
    const root = document.getElementById('view-wifi');
    const url = h('span', { class: 'url' });
    const copy = h('button', { class: 'btn', type: 'button' }, icon('copy'), 'Copy');
    const steps = h('section', { class: 'panel', 'aria-labelledby': 'wifi-steps-title' },
        h('h2', { class: 'section-title', id: 'wifi-steps-title' }, 'Run it on the TV'),
        h('ol', { class: 'steps' },
            h('li', {}, h('span', {}, 'On the TV, open the ', h('strong', {}, 'Internet'), ' browser app.')),
            h('li', {}, h('div', {}, h('span', {}, 'Go to this address:'), h('div', { class: 'url-box' }, url, copy))),
            h('li', {}, h('span', {}, 'Keep the page open for about half a minute. The result shows up here, and on the TV.'))));

    const result = h('section', { class: 'panel', 'aria-labelledby': 'wifi-result-title', 'aria-live': 'polite' });
    root.append(
        h('div', { class: 'page-head' }, h('div', {},
            h('h1', { class: 'page-title', id: 'wifi-heading' }, 'Wi-Fi check'),
            h('p', { class: 'lede', id: 'wifi-lede' }))),
        h('div', { class: 'wifi-grid' }, steps, result));

    copy.addEventListener('click', () => ctx.copy(url.textContent, 'Address copied'));

    let phaseKey = '';
    let shownMbps = null;

    function renderResult(view, maxMbps) {
        const key = view.phase + '|' + (view.testedAt || '') + '|' + (view.detail || '');
        if (key === phaseKey) {
            if (view.phase === 'result') setText(result.querySelector('.tested'), view.testedLabel);
            return;
        }
        const previousPhase = phaseKey.split('|')[0];
        phaseKey = key;
        if (view.phase === 'testing') {
            result.replaceChildren(
                h('h2', { class: 'section-title', id: 'wifi-result-title' }, 'The TV is testing'),
                h('div', { class: 'testing-line', 'aria-hidden': 'true' }),
                h('p', { class: 'lede' }, view.detail + '. The whole test takes about 25 seconds.'));
            return;
        }
        if (view.phase === 'result') {
            const figure = h('span', { class: 'figure' }, '0');
            const fill = h('div', { class: 'gauge-fill' });
            const limitAt = Math.min(100, (view.gauge.limit / view.gauge.max) * 100);
            result.replaceChildren(
                h('h2', { class: 'section-title', id: 'wifi-result-title' }, 'Result'),
                h('div', { class: 'result-figure figure' }, figure, h('small', {}, 'Mbps')),
                h('p', { class: 'result-headline' }, view.headline),
                h('div', { class: 'verdict' }, h('i', { class: 'dot', dataset: { tone: view.verdict.tone === 'bad' ? 'bad' : view.verdict.tone === 'good' ? 'good' : 'lamp' } }), h('span', {}, view.verdict.text)),
                h('div', { class: 'gauge', role: 'img', 'aria-label': `${format.mbps(view.mbps)} measured; CKast streams up to ${view.gauge.limit} Mbps` },
                    h('div', { class: 'gauge-track' }, fill),
                    h('span', { class: 'gauge-mark', style: null }),
                    h('span', { class: 'gauge-label' }, `${view.gauge.limit} Mbps limit`),
                    h('span', { class: 'gauge-label end' }, `${view.gauge.max} Mbps`)),
                view.multiLabel ? h('p', { class: 'meta' }, view.multiLabel) : null,
                h('p', { class: 'meta tested' }, view.testedLabel));
            const mark = result.querySelector('.gauge-mark');
            const label = result.querySelector('.gauge-label');
            mark.style.left = limitAt + '%';
            label.style.left = limitAt + '%';
            const target = Math.min(1, view.mbps / view.gauge.max);
            // A new result counts up once; an old one just shows.
            const fresh = previousPhase === 'testing' || shownMbps === null && Date.now() - view.testedAt < 15000;
            tweenNumber(fresh ? 0 : view.mbps, view.mbps, {
                duration: 700,
                onUpdate: (value) => {
                    setText(figure, view.mbps >= 10 ? String(Math.round(value)) : value.toFixed(1));
                    fill.style.setProperty('--fill', (Math.min(1, value / view.gauge.max)).toFixed(4));
                }
            });
            fill.style.setProperty('--fill', fresh ? '0' : target.toFixed(4));
            shownMbps = view.mbps;
            return;
        }
        result.replaceChildren(
            h('h2', { class: 'section-title', id: 'wifi-result-title' }, 'No result yet'),
            h('div', { class: 'idle-result' },
                h('p', {}, 'The TV pulls test data from this laptop for about 25 seconds, first on one connection, the way a movie streams, then on four.'),
                h('p', {}, `CKast streams movies up to ${maxMbps} Mbps over Wi-Fi. Anything heavier plays from a USB drive.`)));
    }

    return {
        update(state) {
            const maxMbps = state.meta.maxMbps || 25;
            const view = model.speedTest(state.status, maxMbps);
            setText(url, view.url || 'This laptop has no network address');
            copy.disabled = !view.url;
            setText(root.querySelector('#wifi-lede'), `How fast this laptop can send a movie to the TV. Up to ${maxMbps} Mbps streams over Wi-Fi.`);
            renderResult(view, maxMbps);
        },
        tick(state) {
            const view = model.speedTest(state.status, state.meta.maxMbps || 25);
            if (view.phase === 'result') {
                const tested = result.querySelector('.tested');
                if (tested) setText(tested, view.testedLabel);
            }
        }
    };
}
