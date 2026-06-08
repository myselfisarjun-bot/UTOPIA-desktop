export const getRemotePlaybackErrorMessage = ({ isOffline, isRateLimited, willSkip }) => {
    if (isOffline) {
        return 'Network unavailable. Reconnect and try again.';
    }

    if (isRateLimited) {
        return 'Streaming is temporarily rate limited. Waiting before the next track.';
    }

    if (willSkip) {
        return 'Could not load this track. Skipping to the next one.';
    }

    return 'Could not load this track. Try again.';
};
