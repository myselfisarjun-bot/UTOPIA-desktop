export const shouldPauseUnexpectedPlayback = ({ wantsPlayback, audioPaused }) => (
    !wantsPlayback && audioPaused === false
);

export const shouldApplyAsyncPlaybackResult = ({ requestedTrackId, currentTrackId }) => (
    Boolean(requestedTrackId) && requestedTrackId === currentTrackId
);

export const shouldKeepPendingImmediatePlayback = ({ requestedPlayback, isCurrentTrack, isCurrentSource }) => (
    Boolean(requestedPlayback) && Boolean(isCurrentTrack) && Boolean(isCurrentSource)
);

export const shouldRunScheduledPlaybackSkip = ({ failedTrackId, currentTrackId }) => (
    shouldApplyAsyncPlaybackResult({ requestedTrackId: failedTrackId, currentTrackId })
);
