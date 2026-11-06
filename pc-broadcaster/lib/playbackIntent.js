// Laptop audio plays this much later than the TV picture (tuned for the
// user's 3.0 speaker setup). Applied to every sync seek, so it holds after
// play, pause, seek and reconnect alike.
const PC_AUDIO_DELAY_SECONDS = 0.006;

// A complete intent survives reconnects; only successful MPV operations are acknowledged.
function createPlaybackIntentReceiver({ player, findLocalMatchingFile, send = () => {}, reportError = () => {}, beforeApply = Promise.resolve() }) {
    let clientId = null;
    let latest = null;
    let appliedRevision = -1;
    let loadedFile = null;
    let closed = false;
    let running = null;
    let volume = null, appliedVolume = null;
    async function applyVolume() {
        if (!volume || !player.getStatus().loaded) return;
        const snapshot = volume;
        if (appliedVolume === snapshot) return;
        // Mute before changing volume; unmute only after the level is set.
        if (snapshot.muted) await player.setMute(true);
        await player.setVolume(snapshot.level);
        if (!snapshot.muted) await player.setMute(false);
        appliedVolume = snapshot;
    }
    function startDrain() {
        if (!running) running = drain().finally(() => { running = null; });
    }
    function receiveVolume(value) {
        if (closed || !value || typeof value.clientId !== 'string' || !value.clientId ||
            !Number.isSafeInteger(value.revision) || value.revision < 0 ||
            !Number.isInteger(value.level) || value.level < 0 || value.level > 100 || typeof value.muted !== 'boolean') return false;
        if (clientId && value.clientId !== clientId) return false;
        clientId = value.clientId;
        if (!volume || value.revision > volume.revision) volume = { ...value };
        startDrain();
        return true;
    }

    function reply(payload) {
        if (!closed) { try { send(payload); } catch (_) {} }
    }

    async function drain() {
        await beforeApply;
        while (!closed && latest && latest.revision > appliedRevision) {
            const intent = latest;
            const current = () => !closed && latest.revision === intent.revision;
            try {
                if (intent.state === 'stopped') {
                    await player.stop();
                    loadedFile = null;
                } else {
                    const file = await findLocalMatchingFile(intent.file);
                    if (!current()) continue;
                    if (!file) {
                        await player.stop();
                        loadedFile = null;
                        throw new Error('No matching PC file for ' + intent.file);
                    }
                    if (loadedFile !== file || !player.getStatus().loaded) {
                        // Stop old audio before opening a replacement, including failed opens.
                        await player.stop();
                        if (!current()) continue;
                        await player.open(file);
                        loadedFile = file;
                        appliedVolume = null;
                    }
                    if (!current()) continue;
                    await player.pause();
                    if (!current()) continue;
                    await player.seek(Math.max(0, intent.position - PC_AUDIO_DELAY_SECONDS));
                    if (!current()) continue;
                    await player.setSpeed(1);
                    if (!current()) continue;
                    await applyVolume();
                    if (!current()) continue;
                    // While the TV is seeking or buffering, audio waits paused at its position.
                    if (intent.state === 'playing' && !intent.seeking && !intent.buffering) await player.play();
                }
                if (!current()) continue;
                appliedRevision = intent.revision;
                reply({ type: 'intent_ack', clientId, revision: appliedRevision });
            } catch (err) {
                reportError('playback_intent_failed', err);
                if (!current()) continue;
                reply({ type: 'intent_error', clientId, revision: intent.revision, error: err.message });
                break; // The sender retries; never acknowledge a failed operation.
            }
        }
        if (!closed) {
            try { await applyVolume(); }
            catch (err) { reportError('tv_volume_failed', err); }
        }
    }

    function receive(intent) {
        if (closed || !intent || typeof intent.clientId !== 'string' || !intent.clientId ||
            !Number.isSafeInteger(intent.revision) || intent.revision < 0 ||
            !['playing', 'paused', 'stopped'].includes(intent.state) ||
            !Number.isFinite(intent.position) || intent.position < 0 ||
            (intent.state !== 'stopped' && (typeof intent.file !== 'string' || !intent.file))) return false;
        if (clientId && clientId !== intent.clientId) return false;
        clientId = intent.clientId;
        if (latest && intent.revision < latest.revision) return true;
        if (intent.revision === appliedRevision) {
            reply({ type: 'intent_ack', clientId, revision: appliedRevision });
            return true;
        }
        latest = { ...intent };
        startDrain();
        return true;
    }

    return {
        receive,
        receiveVolume,
        close() { closed = true; },
        whenIdle: () => running || Promise.resolve(),
        getState: () => ({ clientId, appliedRevision, pendingRevision: latest && latest.revision })
    };
}

module.exports = { createPlaybackIntentReceiver, PC_AUDIO_DELAY_SECONDS };
