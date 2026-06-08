import { useCallback, useEffect, useMemo, useRef } from 'react';

export const usePlaybackCoordinator = ({
    audioRef,
    currentTrack,
    currentTime,
    duration,
    hasFiniteDuration,
    hasTrack,
    isPlaybackAtEnd,
    isPlaying,
    handleSeek,
    playLoadedAudioImmediately,
    playNext,
    playPrevious,
    playTrackImmediately,
    setIsPlaying,
    toggleRepeat,
    toggleShuffle,
}) => {
    const playbackStateRef = useRef({
        currentTrack,
        currentTime,
        duration,
        hasFiniteDuration,
        hasTrack,
        isPlaybackAtEnd,
        isPlaying,
    });

    useEffect(() => {
        playbackStateRef.current = {
            currentTrack,
            currentTime,
            duration,
            hasFiniteDuration,
            hasTrack,
            isPlaybackAtEnd,
            isPlaying,
        };
    }, [currentTrack, currentTime, duration, hasFiniteDuration, hasTrack, isPlaybackAtEnd, isPlaying]);

    const seekTo = useCallback((time) => {
        if (!playbackStateRef.current.hasTrack) return false;

        const nextTime = Number(time);
        if (!Number.isFinite(nextTime)) return false;

        handleSeek(nextTime);
        return true;
    }, [handleSeek]);

    const seekBy = useCallback((offset) => {
        const { currentTime: liveTime, duration: liveDuration, hasFiniteDuration: canSeek, hasTrack: hasLiveTrack } = playbackStateRef.current;
        if (!hasLiveTrack || !canSeek) return false;

        const nextOffset = Number(offset);
        if (!Number.isFinite(nextOffset)) return false;

        const baseTime = Number.isFinite(liveTime) ? liveTime : 0;
        const nextTime = Math.min(Math.max(baseTime + nextOffset, 0), liveDuration);
        handleSeek(nextTime);
        return true;
    }, [handleSeek]);

    const playTrack = useCallback((track = playbackStateRef.current.currentTrack) => {
        if (!track) return false;

        const started = playTrackImmediately(track);
        if (started) {
            setIsPlaying(true);
        }

        return started;
    }, [playTrackImmediately, setIsPlaying]);

    const play = useCallback(() => {
        const { currentTrack: liveTrack, hasTrack: hasLiveTrack, isPlaybackAtEnd: isAtEnd } = playbackStateRef.current;
        if (!hasLiveTrack) return false;

        const audio = audioRef.current;
        if (!audio) {
            setIsPlaying(true);
            return true;
        }

        if (isAtEnd || audio.ended) {
            handleSeek(0);
            setIsPlaying(true);
            return true;
        }

        if ((!audio.src || audio.error) && liveTrack) {
            return playTrack(liveTrack);
        }

        if (playLoadedAudioImmediately()) {
            return true;
        }

        setIsPlaying(true);
        return true;
    }, [audioRef, handleSeek, playLoadedAudioImmediately, playTrack, setIsPlaying]);

    const pause = useCallback(() => {
        if (!playbackStateRef.current.hasTrack) return false;
        setIsPlaying(false);
        return true;
    }, [setIsPlaying]);

    const playPause = useCallback(() => (
        playbackStateRef.current.isPlaying ? pause() : play()
    ), [pause, play]);

    const next = useCallback((force = true) => {
        if (!playbackStateRef.current.hasTrack) return false;
        playNext(force);
        return true;
    }, [playNext]);

    const previous = useCallback(() => {
        if (!playbackStateRef.current.hasTrack) return false;
        playPrevious();
        return true;
    }, [playPrevious]);

    const shuffle = useCallback(() => {
        if (!playbackStateRef.current.hasTrack) return false;
        toggleShuffle();
        return true;
    }, [toggleShuffle]);

    const repeat = useCallback(() => {
        if (!playbackStateRef.current.hasTrack) return false;
        toggleRepeat();
        return true;
    }, [toggleRepeat]);

    return useMemo(() => ({
        next,
        pause,
        play,
        playPause,
        playTrack,
        previous,
        repeat,
        seekBy,
        seekTo,
        shuffle,
    }), [next, pause, play, playPause, playTrack, previous, repeat, seekBy, seekTo, shuffle]);
};
