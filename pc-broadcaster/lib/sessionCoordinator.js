const fs = require('fs');

function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function buildSessionSnapshot({ libraryId, filePath, status }) {
    const player = status && status.player ? status.player : {};
    const streamOptions = status && status.streamOptions ? status.streamOptions : {};
    return {
        schemaVersion: 1,
        savedAt: new Date().toISOString(),
        libraryId: libraryId || null,
        filePath,
        positionSeconds: Math.max(0, finiteNumber(player.timePos)),
        durationSeconds: Math.max(0, finiteNumber(player.duration)),
        volume: Math.max(0, Math.min(100, finiteNumber(player.volume, 100))),
        audioTrackId: player.selectedAudioTrackId != null && Number(player.selectedAudioTrackId) > 0 && Number.isInteger(Number(player.selectedAudioTrackId))
            ? Number(player.selectedAudioTrackId)
            : null,
        audioDelaySeconds: finiteNumber(player.audioDelay),
        streamOptions: { ...streamOptions },
        tvWasActive: !!(
            status &&
            status.tvVideo &&
            status.tvVideo.playbackAvailable
        )
    };
}

function validateSession(session) {
    return !!(
        session &&
        session.schemaVersion === 1 &&
        typeof session.filePath === 'string' &&
        fs.existsSync(session.filePath)
    );
}

async function restoreSession(session, actions) {
    if (!session || typeof session.filePath !== 'string') {
        throw new Error('There is no playback session to resume.');
    }

    await actions.openMedia({ filePath: session.filePath });
    await actions.setStreamOptions(session.streamOptions || {});
    await actions.setVolume({ volume: session.volume });
    if (session.audioTrackId != null && Number(session.audioTrackId) > 0 && Number.isInteger(Number(session.audioTrackId))) {
        await actions.setAudioTrack({ audioTrackId: Number(session.audioTrackId) });
    }
    await actions.setAudioDelay({
        delaySeconds: finiteNumber(session.audioDelaySeconds)
    });
    await actions.seek({
        time: Math.max(0, finiteNumber(session.positionSeconds)),
        autoPlay: false
    });
    if (session.tvWasActive) {
        await actions.startTvVideo({
            ...(session.streamOptions || {}),
            autoPlay: false
        });
    }
    await actions.pause();
    return actions.getStatus ? actions.getStatus() : null;
}

module.exports = {
    buildSessionSnapshot,
    restoreSession,
    validateSession
};
