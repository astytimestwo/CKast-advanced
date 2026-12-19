// Motion that means something: the lamp striking when the TV connects, the
// film running while picture and sound play, a subtitle track landing on the
// TV. Everything here respects prefers-reduced-motion, and idle loops pause
// while the window is hidden (the laptop is busy playing the sound).

export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_EXIT = 'cubic-bezier(0.4, 0, 1, 1)';

const reduceQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const reducedListeners = new Set();
if (reduceQuery) reduceQuery.addEventListener('change', () => reducedListeners.forEach((listener) => listener(reduceQuery.matches)));

export function reducedMotion() {
    return !!(reduceQuery && reduceQuery.matches);
}

export function onReducedMotionChange(listener) {
    reducedListeners.add(listener);
    return () => reducedListeners.delete(listener);
}

// One-shot feedback. Returns the Animation, or null when motion is reduced.
export function play(element, keyframes, options = {}) {
    if (!element || reducedMotion() || typeof element.animate !== 'function') return null;
    return element.animate(keyframes, { duration: 200, easing: EASE, fill: 'none', ...options });
}

// Numbers that change glide to their new value (lip sync, speed result).
export function tweenNumber(from, to, { duration = 180, onUpdate, easing = (t) => 1 - Math.pow(1 - t, 3) } = {}) {
    if (reducedMotion() || !Number.isFinite(from) || from === to || document.hidden) {
        onUpdate(to);
        return () => {};
    }
    const start = performance.now();
    let frame = 0;
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        onUpdate(from + (to - from) * easing(t));
        if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
}

// Ramp an Animation's speed instead of stopping it dead: the film spools
// down on pause and up on play.
export function rampPlaybackRate(animation, target, duration = 600) {
    if (!animation) return () => {};
    if (reducedMotion()) {
        animation.updatePlaybackRate(target);
        if (target === 0) animation.pause();
        return () => {};
    }
    if (target > 0 && animation.playState !== 'running') {
        animation.playbackRate = 0.0001;
        animation.play();
    }
    const from = animation.playbackRate;
    const start = performance.now();
    let frame = 0;
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const rate = from + (target - from) * eased;
        animation.playbackRate = Math.max(0.0001, rate);
        if (t < 1) frame = requestAnimationFrame(step);
        else if (target === 0) animation.pause();
        else animation.playbackRate = target;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
}

// Section changes go through a View Transition: the old view fades, the
// new one rises a few pixels (see shell.css).
export function viewTransition(update) {
    if (typeof document.startViewTransition !== 'function' || document.hidden) {
        update();
        return Promise.resolve();
    }
    const transition = document.startViewTransition(update);
    return transition.finished.catch(() => {});
}

// FLIP: a node that moved animates from where it was to where it is.
export function flipFrom(element, before) {
    if (!before || reducedMotion()) return null;
    const after = element.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (!dx && !dy) return null;
    return play(element, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320 });
}

// Idle loops (the film strip, a sending subtitle, a reconnecting lamp) stop
// while the window is hidden and pick up where they were when it returns.
const pausedByHiding = new Set();
function isIdleLoop(animation) {
    const timing = animation.effect && animation.effect.getTiming ? animation.effect.getTiming() : null;
    return !!timing && timing.iterations === Infinity;
}

export function watchVisibility(onChange = () => {}) {
    const apply = () => {
        const hidden = document.hidden;
        document.documentElement.dataset.hidden = hidden ? 'true' : 'false';
        if (hidden) {
            for (const animation of document.getAnimations()) {
                if (animation.playState === 'running' && isIdleLoop(animation)) {
                    animation.pause();
                    pausedByHiding.add(animation);
                }
            }
        } else {
            for (const animation of pausedByHiding) {
                if (animation.playState === 'paused') animation.play();
            }
            pausedByHiding.clear();
        }
        onChange(hidden);
    };
    document.addEventListener('visibilitychange', apply);
    apply();
}

// An Animation that the visibility watcher paused must not be resumed by
// anyone else while the window is still hidden.
export function canRun() {
    return !document.hidden;
}
