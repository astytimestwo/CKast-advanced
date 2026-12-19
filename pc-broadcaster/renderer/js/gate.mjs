// The gate: a strip of 35 mm film running past the projector. The movie's
// frames on top, its optical soundtrack underneath. It runs while the TV
// plays, spools down when it pauses, shows film leader while there is no
// movie, and draws the lip-sync offset to scale: the amber mark is where
// this frame's sound is, so it sits under the lit frame when picture and
// sound are together and moves right when the sound plays later.

import { h, icon, cssUrl, setData, setText, show } from './dom.mjs';
import { rampPlaybackRate, reducedMotion, onReducedMotionChange } from './motion.mjs';

const GATE_AT = 0.38; // the gate's place across the strip
import { FRAME_MS } from './model.mjs';
import * as format from './format.mjs';

const FRAMES_PER_LOOP = 8;
const SECONDS_PER_FRAME = 1.6; // calm, not real speed: it shows that the movie runs
const LEADER = ['8', '7', '6', '5', '4', '3', '2', ''];
const SOUND_HEIGHT = 28;

// A small seeded generator, so each movie keeps its own soundtrack shape.
function seeded(text) {
    let hash = 2166136261;
    for (const char of String(text || 'ckast')) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return () => {
        hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
        hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
        hash ^= hash >>> 16;
        return (hash >>> 0) / 4294967296;
    };
}

// Variable-area soundtrack: a waveform mirrored around the band's middle,
// periodic over one loop of the strip so the motion never jumps.
function soundtrackPath(width, loop, seed, silent) {
    const random = seeded(seed);
    const harmonics = Array.from({ length: 9 }, (_, i) => ({
        k: [2, 3, 5, 8, 13, 21, 34, 55, 89][i],
        amplitude: (0.35 + random()) / (1 + i * 0.35),
        phase: random() * Math.PI * 2
    }));
    const middle = SOUND_HEIGHT / 2;
    const amplitudeAt = (x) => {
        if (silent) return 0.6;
        const t = ((x % loop) + loop) % loop / loop * Math.PI * 2;
        let value = 0;
        for (const wave of harmonics) value += wave.amplitude * Math.sin(wave.k * t + wave.phase);
        const envelope = 0.55 + 0.45 * Math.sin(3 * t + harmonics[0].phase);
        return 1.2 + Math.min(11.5, Math.abs(value) * 4.2 * envelope);
    };
    const top = [];
    const bottom = [];
    for (let x = 0; x <= width; x += 3) {
        const amplitude = amplitudeAt(x).toFixed(2);
        top.push(x + ' ' + (middle - amplitude).toFixed(2));
        bottom.push(x + ' ' + (middle + Number(amplitude)).toFixed(2));
    }
    return 'M' + top.join('L') + 'L' + bottom.reverse().join('L') + 'Z';
}

export function createGate() {
    const frames = h('div', { class: 'gate-frames' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('height', String(SOUND_HEIGHT));
    const wave = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    wave.setAttribute('class', 'wave');
    svg.append(wave);
    const sound = h('div', { class: 'gate-sound' }, svg);
    const track = h('div', { class: 'gate-track' }, h('div', { class: 'gate-perfs' }), frames, sound, h('div', { class: 'gate-perfs' }));
    const line = h('div', { class: 'gate-line' });
    const mark = h('div', { class: 'gate-mark' });
    const bracket = h('div', { class: 'gate-bracket' });
    const offsetLabel = h('div', { class: 'gate-offset', hidden: true });
    const film = h('div', { class: 'gate-film', 'aria-hidden': 'true' },
        track, h('div', { class: 'gate-shade' }), h('div', { class: 'gate-window' }), line, bracket, mark, offsetLabel);
    const timecode = h('span', { class: 'timecode figure' }, '0:00');
    const duration = h('span', { class: 'gate-duration' }, '');
    const fill = h('div', { class: 'timeline-fill' });
    const bar = h('div', { class: 'timeline-bar' }, fill);
    const timeline = h('div', { class: 'timeline' }, timecode, bar, duration);
    const soundLabel = h('span', { class: 'gate-sound-label' }, 'Sound from this laptop');
    const caption = h('div', { class: 'gate-caption' },
        h('span', {}, icon('tv'), 'Picture on the TV'),
        timeline,
        h('span', {}, soundLabel, icon('laptop')));
    const element = h('div', { class: 'gate', dataset: { mode: 'leader', lamp: 'off', sound: 'none' } }, film, caption);

    let pitch = 120;
    let frameWidth = 112;
    let loop = pitch * FRAMES_PER_LOOP;
    const frameMs = SECONDS_PER_FRAME * 1000;
    let built = '';
    let current = { mode: 'leader', running: false, sound: 'none', offsetFrames: 0, artwork: null, seed: '', lamp: false };
    let animation = null;
    let running = false;
    let cancelRamp = () => {};

    function measure() {
        const style = getComputedStyle(element);
        frameWidth = parseFloat(style.getPropertyValue('--frame-w')) || 112;
        const gap = parseFloat(style.getPropertyValue('--frame-gap')) || 8;
        pitch = frameWidth + gap;
        loop = pitch * FRAMES_PER_LOOP;
    }

    function build() {
        const width = film.clientWidth || 960;
        const count = Math.ceil((width + loop) / pitch) + 3;
        // Start one frame early so that, whenever the film is still, a whole
        // frame sits in the gate.
        const frameStart = width * GATE_AT - frameWidth / 2;
        const offset = ((frameStart % pitch) + pitch) % pitch;
        track.style.left = (offset - pitch).toFixed(1) + 'px';
        const key = [current.mode, current.artwork, current.seed, current.sound === 'silent', count, offset.toFixed(1)].join('|');
        if (key === built) return;
        built = key;
        frames.replaceChildren();
        for (let i = 0; i < count; i++) {
            const frame = h('div', { class: 'gate-frame' });
            if (current.mode === 'film' && current.artwork) {
                frame.style.backgroundImage = cssUrl(current.artwork);
                // Consecutive frames of a slow pan, repeating every loop.
                frame.style.backgroundPosition = (50 + 8 * Math.sin((2 * Math.PI * i) / FRAMES_PER_LOOP)).toFixed(1) + '% 50%';
            } else if (current.mode !== 'film') {
                frame.dataset.leader = '';
                frame.textContent = LEADER[i % LEADER.length];
            }
            frames.append(frame);
        }
        const trackWidth = count * pitch;
        svg.setAttribute('width', String(trackWidth));
        svg.setAttribute('viewBox', `0 0 ${trackWidth} ${SOUND_HEIGHT}`);
        wave.setAttribute('d', soundtrackPath(trackWidth, loop, current.seed, current.sound === 'silent' || current.mode !== 'film'));
        makeAnimation();
    }

    function makeAnimation() {
        const progress = animation && animation.effect ? (animation.currentTime || 0) / (animation.effect.getTiming().duration || 1) : 0;
        if (animation) animation.cancel();
        animation = null;
        if (reducedMotion() || typeof track.animate !== 'function') return;
        const duration = FRAMES_PER_LOOP * SECONDS_PER_FRAME * 1000;
        animation = track.animate(
            [{ transform: 'translateX(0)' }, { transform: `translateX(${-loop}px)` }],
            { duration, iterations: Infinity, easing: 'linear', id: 'film' }
        );
        const at = (progress % 1) * duration;
        if (running && !document.hidden) {
            animation.currentTime = at;
            animation.playbackRate = 1;
        } else {
            animation.pause();
            animation.currentTime = Math.round(at / frameMs) * frameMs;
        }
    }

    // On pause the film coasts to rest on the next whole frame. Easing out
    // over twice the distance starts at the running speed, so nothing jolts.
    function spoolDown() {
        const start = animation.currentTime || 0;
        const target = Math.ceil((start - 0.5) / frameMs) * frameMs;
        const distance = Math.max(0, target - start);
        animation.pause();
        if (distance < 1 || reducedMotion() || document.hidden) {
            animation.currentTime = target;
            return () => {};
        }
        const duration = Math.max(300, Math.min(3200, 2 * distance));
        const began = performance.now();
        let frame = 0;
        const step = (now) => {
            const t = Math.min(1, (now - began) / duration);
            animation.currentTime = start + distance * (1 - (1 - t) * (1 - t));
            if (t < 1) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        return () => cancelAnimationFrame(frame);
    }

    function setRunning(next) {
        if (next === running) return;
        running = next;
        cancelRamp();
        if (!animation) return;
        if (document.hidden) {
            if (!running) animation.pause();
            return;
        }
        cancelRamp = running ? rampPlaybackRate(animation, 1, 500) : spoolDown();
    }

    function placeMark(offsetFrames) {
        const width = film.clientWidth || 960;
        const gateX = width * GATE_AT;
        const limit = Math.max(pitch, Math.min(width - gateX, gateX) - 24);
        const raw = offsetFrames * pitch;
        const shift = Math.max(-limit, Math.min(limit, raw));
        element.style.setProperty('--sync-shift', shift.toFixed(1) + 'px');
        element.style.setProperty('--sync-scale', shift.toFixed(1));
        const ms = Math.round(offsetFrames * FRAME_MS);
        show(offsetLabel, ms !== 0 && current.sound !== 'silent' && current.mode === 'film');
        setText(offsetLabel, format.signedMs(ms) + (Math.abs(raw) > limit ? ' ›' : ''));
        setData(element, 'side', shift > 0 ? 'later' : shift < 0 ? 'earlier' : 'together');
    }

    new ResizeObserver(() => { measure(); build(); placeMark(current.offsetFrames); }).observe(film);
    onReducedMotionChange(() => makeAnimation());
    document.addEventListener('visibilitychange', () => {
        if (!animation) return;
        cancelRamp();
        if (document.hidden) animation.pause();
        else if (running) { animation.playbackRate = 1; animation.play(); }
        else animation.currentTime = Math.round((animation.currentTime || 0) / frameMs) * frameMs;
    });

    return {
        element,
        update(gate) {
            current = gate;
            setData(element, 'mode', gate.mode);
            setData(element, 'lamp', gate.lamp ? 'on' : 'off');
            setData(element, 'sound', gate.sound);
            setText(soundLabel, gate.sound === 'silent' ? 'No sound from this laptop' : gate.sound === 'waiting' ? 'Sound waiting' : 'Sound from this laptop');
            build();
            placeMark(gate.offsetFrames || 0);
            setRunning(!!gate.running);
        },
        setTime(position, total, progress) {
            setText(timecode, position);
            setText(duration, total);
            show(bar, progress !== null);
            fill.style.setProperty('--progress', progress === null ? '0' : progress.toFixed(4));
        }
    };
}
