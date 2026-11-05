const DEFAULT_SEEK_DEBOUNCE_MS = 40;
const DEFAULT_SEEK_FALLBACK_MS = 750;
const DEFAULT_OPEN_START_MS = 15;
const { createPlaybackIntentReceiver } = require('./playbackIntent');

function createTvUsbSyncSession(options = {}) {
    const player = options.player;
    const findLocalMatchingFile = options.findLocalMatchingFile || (() => null);
    const mediaDirectory = options.mediaDirectory || 'the configured PC media folder';
    const log = options.log || (() => {});
    const reportError = options.reportError || (() => {});
    const seekDebounceMs = Number.isFinite(options.seekDebounceMs)
        ? options.seekDebounceMs
        : DEFAULT_SEEK_DEBOUNCE_MS;
    const seekFallbackMs = Number.isFinite(options.seekFallbackMs)
        ? options.seekFallbackMs
        : DEFAULT_SEEK_FALLBACK_MS;
    const openStartMs = Number.isFinite(options.openStartMs)
        ? options.openStartMs
        : DEFAULT_OPEN_START_MS;

    if (!player) throw new Error('TV USB sync requires a player');

    let phase = 'idle';
    let desiredPlaying = false;
    let operationQueue = Promise.resolve();
    let seekDebounceTimer = null;
    let seekFallbackTimer = null;
    let openStartTimer = null;
    let pendingSeek = null;
    let seekGeneration = 0;
    let closed = false;
    const intentReceiver = createPlaybackIntentReceiver({
        player, findLocalMatchingFile, reportError,
        send: options.send,
        beforeApply: options.beforeApply
    });
    let usesIntents = false;

    function enqueue(label, operation) {
        operationQueue = operationQueue
            .then(async () => {
                if (closed) return;
                await operation();
            })
            .catch((err) => reportError(label, err));
        return operationQueue;
    }

    function clearTimer(timer) {
        if (timer) clearTimeout(timer);
    }

    function clearOpenStart() {
        clearTimer(openStartTimer);
        openStartTimer = null;
    }

    function clearSeekTimers() {
        clearTimer(seekDebounceTimer);
        clearTimer(seekFallbackTimer);
        seekDebounceTimer = null;
        seekFallbackTimer = null;
    }

    function cancelPendingSeek() {
        clearSeekTimers();
        seekGeneration += 1;
        pendingSeek = null;
    }

    async function setNormalSpeed() {
        try {
            await player.setSpeed(1.0);
        } catch (err) {
            reportError('tv_usb_sync_speed_error', err);
        }
    }

    function finishSeek(generation, finalTime, reason) {
        const seek = pendingSeek;
        if (!seek || seek.generation !== generation || seek.completionQueued) return;

        seek.completionQueued = true;
        clearSeekTimers();

        enqueue('tv_usb_sync_seek_finish_error', async () => {
            if (!pendingSeek || pendingSeek.generation !== generation) return;

            const status = player.getStatus();
            if (status.loaded) {
                if (Number.isFinite(finalTime)) {
                    await player.seek(finalTime);
                }

                if (desiredPlaying) {
                    await setNormalSpeed();
                    await player.play();
                    phase = 'playing';
                    log('[CKast Sync] Seek settled (' + reason + ') -> audio resumed at '
                        + (Number.isFinite(finalTime) ? finalTime : seek.targetTime) + 's');
                } else {
                    await player.pause();
                    phase = 'paused';
                }
            }

            if (pendingSeek && pendingSeek.generation === generation) {
                pendingSeek = null;
            }
        });
    }

    function scheduleSeekFallback(generation) {
        clearTimer(seekFallbackTimer);
        seekFallbackTimer = setTimeout(() => {
            seekFallbackTimer = null;
            finishSeek(generation, null, 'fallback');
        }, seekFallbackMs);
    }

    function handleOpen(payload) {
        phase = 'opening';
        // Opening a TV file starts playback automatically. Later explicit
        // play/pause/stop messages are the only events that change this intent.
        desiredPlaying = true;
        clearOpenStart();
        cancelPendingSeek();

        const matchedFile = findLocalMatchingFile(payload.file);
        enqueue('tv_usb_sync_open_error', async () => {
            if (matchedFile) {
                log('[CKast Sync] TV opened ' + payload.file
                    + ' -> Matched PC audio file: ' + matchedFile);
                await player.open(matchedFile);
                await setNormalSpeed();
            } else {
                await player.stop();
                log('[CKast Sync] TV opened ' + payload.file
                    + ' (Place matching file in ' + mediaDirectory + ' for local PC audio)');
            }
        });
    }

    function handlePlay(payload) {
        desiredPlaying = true;
        phase = 'playing';
        clearOpenStart();
        cancelPendingSeek();

        enqueue('tv_usb_sync_play_error', async () => {
            const status = player.getStatus();
            if (!status.loaded) return;

            if (Number.isFinite(payload.timePos)) {
                await player.seek(payload.timePos);
            }
            await setNormalSpeed();
            await player.play();
            log('[CKast Sync] Playback started at ' + (payload.timePos || 0) + 's');
        });
    }

    function handlePause(payload) {
        desiredPlaying = false;
        phase = 'paused';
        clearOpenStart();
        cancelPendingSeek();

        enqueue('tv_usb_sync_pause_error', async () => {
            await player.pause();
            if (Number.isFinite(payload.timePos)) {
                await player.seek(payload.timePos);
            }
            log('[CKast Sync] Playback paused at ' + (payload.timePos || 0) + 's');
        });
    }

    function handleSeek(payload) {
        phase = 'seeking';
        clearOpenStart();
        clearSeekTimers();

        const targetTime = Number.isFinite(payload.targetTime)
            ? payload.targetTime
            : payload.timePos;
        const generation = ++seekGeneration;
        pendingSeek = {
            generation,
            targetTime,
            applied: false,
            completionQueued: false
        };

        seekDebounceTimer = setTimeout(() => {
            seekDebounceTimer = null;
            enqueue('tv_usb_sync_seek_error', async () => {
                const seek = pendingSeek;
                if (!seek || seek.generation !== generation) return;

                const status = player.getStatus();
                if (!status.loaded || !Number.isFinite(targetTime)) {
                    pendingSeek = null;
                    return;
                }

                await player.pause();
                await player.seek(targetTime);
                await setNormalSpeed();

                if (pendingSeek && pendingSeek.generation === generation) {
                    pendingSeek.applied = true;
                    scheduleSeekFallback(generation);
                }
            });
        }, seekDebounceMs);
    }

    function handleSeekDone(payload) {
        if (!pendingSeek) return;
        finishSeek(pendingSeek.generation, payload.timePos, 'seek_done');
    }

    function normalizedPlaybackState(payload) {
        const state = payload.state || payload.playbackState || '';
        return String(state).toUpperCase();
    }

    function handleSyncState(payload) {
        const playbackState = normalizedPlaybackState(payload);

        // Telemetry may confirm completion of a seek which did not emit
        // seek_done, but it never overrides the latest explicit play/pause intent.
        if (pendingSeek
            && pendingSeek.applied
            && playbackState === 'PLAYING') {
            finishSeek(pendingSeek.generation, payload.currentTime, 'telemetry');
            return;
        }

        // Preserve the existing initial alignment behavior after open. This is
        // the only non-seek transition driven by telemetry.
        if (phase !== 'opening'
            || !desiredPlaying
            || playbackState === 'PAUSED'
            || !Number.isFinite(payload.currentTime)) {
            return;
        }

        clearOpenStart();
        openStartTimer = setTimeout(() => {
            openStartTimer = null;
            enqueue('tv_usb_sync_initial_start_error', async () => {
                if (phase !== 'opening' || !desiredPlaying) return;

                const status = player.getStatus();
                if (status.loaded && status.paused) {
                    await player.seek(payload.currentTime);
                    await setNormalSpeed();
                    if (!desiredPlaying) return;
                    await player.play();
                    phase = 'playing';
                    log('[CKast Sync] Initial playback started from TV sync at '
                        + payload.currentTime + 's');
                }
            });
        }, openStartMs);
    }

    function handleStop() {
        desiredPlaying = false;
        phase = 'idle';
        clearOpenStart();
        cancelPendingSeek();

        enqueue('tv_usb_sync_stop_error', async () => {
            await player.stop();
            log('[CKast Sync] Playback stopped');
        });
    }

    function handleMessage(payload) {
        if (closed || !payload || !payload.type) return;
        if (payload.type === 'tv_volume') { intentReceiver.receiveVolume(payload.volume); return; }
        if (payload.intent) {
            if (intentReceiver.receive(payload.intent)) {
                usesIntents = true;
                clearOpenStart();
                cancelPendingSeek();
            }
            return;
        }
        if (usesIntents) return; // Unversioned telemetry cannot override versioned intent.

        if (payload.type === 'open') handleOpen(payload);
        else if (payload.type === 'play') handlePlay(payload);
        else if (payload.type === 'pause') handlePause(payload);
        else if (payload.type === 'seek') handleSeek(payload);
        else if (payload.type === 'seek_done') handleSeekDone(payload);
        else if (payload.type === 'sync_state') handleSyncState(payload);
        else if (payload.type === 'stop') handleStop();
    }

    function receive(message, isBinary) {
        if (isBinary || closed) return;
        try {
            const payload = JSON.parse(message.toString('utf8'));
            handleMessage(payload);
        } catch (err) {
            reportError('tv_usb_sync_message_error', err);
        }
    }

    function close() {
        closed = true;
        intentReceiver.close();
        clearOpenStart();
        clearSeekTimers();
        pendingSeek = null;
    }

    return {
        close,
        getState: () => ({
            phase,
            desiredPlaying,
            seeking: !!pendingSeek
        }),
        handleMessage,
        receive,
        whenIdle: () => Promise.all([operationQueue, intentReceiver.whenIdle()])
    };
}

module.exports = {
    createTvUsbSyncSession,
    DEFAULT_SEEK_DEBOUNCE_MS,
    DEFAULT_SEEK_FALLBACK_MS
};
