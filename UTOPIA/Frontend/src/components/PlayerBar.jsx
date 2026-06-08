import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
    FiPlay, FiPause, FiSkipBack, FiSkipForward,
    FiRepeat, FiShuffle, FiVolume2, FiVolumeX, FiList, FiFileText, FiMoreVertical, FiMusic,
    FiMaximize, FiMinimize
} from 'react-icons/fi';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import SongMenu from './SongMenu';
import { usePlayback } from '../hooks/usePlayback';

const END_DISPLAY_EPSILON_SECONDS = 0.05;

const formatTime = (time) => {
    if (!Number.isFinite(time) || time <= 0) return "0:00";
    const hours = Math.floor(time / 3600);
    const minutes = Math.floor((time % 3600) / 60);
    const seconds = Math.floor(time % 60);
    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

const formatDurationTime = (time) => {
    if (!Number.isFinite(time) || time <= 0) return "0:00";
    return formatTime(Math.max(1, Math.round(time)));
};

const formatPositionTime = (time, duration) => {
    const safeTime = Number.isFinite(time) ? Math.max(time, 0) : 0;
    if (!Number.isFinite(duration) || duration <= 0) {
        return formatTime(safeTime);
    }

    if (safeTime >= Math.max(0, duration - END_DISPLAY_EPSILON_SECONDS)) {
        return formatDurationTime(duration);
    }

    return formatTime(Math.min(safeTime, duration));
};

const activeControlIndicatorClass = "pointer-events-none absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white shadow-[0_0_4px_rgba(255,255,255,0.8)]";

const getActiveScrubContext = () => {
    const { currentTrack, playbackVersion } = useStore.getState();
    return {
        trackId: currentTrack?.id || null,
        playbackVersion: Number.isFinite(playbackVersion) ? playbackVersion : 0,
    };
};

const scrubContextsMatch = (expected, actual) => {
    return Boolean(
        expected?.trackId &&
        expected.trackId === actual?.trackId &&
        expected.playbackVersion === actual?.playbackVersion
    );
};

const isPointerCaptureUnavailable = (error) => {
    return error?.name === 'NotFoundError' || error?.name === 'InvalidPointerId';
};

const setPointerCaptureSafely = (target, pointerId) => {
    if (!target?.setPointerCapture || pointerId == null) return;

    try {
        target.setPointerCapture(pointerId);
    } catch (error) {
        if (!isPointerCaptureUnavailable(error)) {
            throw error;
        }
    }
};

const releasePointerCaptureSafely = (target, pointerId) => {
    if (!target?.releasePointerCapture || pointerId == null) return;

    try {
        target.releasePointerCapture(pointerId);
    } catch (error) {
        if (!isPointerCaptureUnavailable(error)) {
            throw error;
        }
    }
};

const PlayerBar = () => {
    // Global Store State - Optimized with useShallow to prevent re-renders on 'progress' updates
    const {
        currentTrack,
        isPlaying,
        setIsPlaying,
        playNext,
        playPrevious,
        volume,
        setVolume,
        isMuted,
        setMuted,
        isShuffling,
        toggleShuffle,
        repeatMode,
        toggleRepeat,
        currentView,
        setCurrentView,
        showQueue,
        toggleQueue,
        showLyrics,
        toggleLyrics,
        isFullScreen,
        toggleFullScreen,
        queue // Needed for length check
    } = useStore(useShallow(state => ({
        currentTrack: state.currentTrack,
        isPlaying: state.isPlaying,
        setIsPlaying: state.setIsPlaying,
        playNext: state.playNext,
        playPrevious: state.playPrevious,
        volume: state.volume,
        setVolume: state.setVolume,
        isMuted: state.isMuted,
        setMuted: state.setMuted,
        isShuffling: state.isShuffling,
        toggleShuffle: state.toggleShuffle,
        repeatMode: state.repeatMode,
        toggleRepeat: state.toggleRepeat,
        currentView: state.currentView,
        setCurrentView: state.setCurrentView,
        showQueue: state.showQueue,
        toggleQueue: state.toggleQueue,
        showLyrics: state.showLyrics,
        toggleLyrics: state.toggleLyrics,
        isFullScreen: state.isFullScreen,
        toggleFullScreen: state.toggleFullScreen,
        queue: state.queue
    })));

    // Audio Ref & Hook
    const audioRef = useRef(null);
    const {
        isLoading,
        currentTime,
        duration,
        handleTimeUpdate,
        handleEnded,
        handleSeek,
        handleCanPlay,
        handleSeeked,
        handleWaiting,
        handlePlayingEvent,
        handleLoadedMetadata,
        handleError,
        playTrackImmediately,
        playLoadedAudioImmediately
    } = usePlayback(audioRef);
    const mediaSessionPositionRef = useRef({
        trackId: null,
        second: null,
        duration: null,
        playbackState: null,
    });
    const mediaSessionSeekStateRef = useRef({
        currentTime: 0,
        duration: 0,
    });

    useEffect(() => {
        mediaSessionSeekStateRef.current = {
            currentTime: Number.isFinite(currentTime) ? currentTime : 0,
            duration: Number.isFinite(duration) ? duration : 0,
        };
    }, [currentTime, duration]);

    // Register global seek handler for LyricsPanel click-to-seek
    useEffect(() => {
        const store = useStore.getState();
        store.setSeekHandler(handleSeek);
        store.setPlaybackController({ playTrack: playTrackImmediately });

        return () => {
            const currentStore = useStore.getState();
            currentStore.setSeekHandler(null);
            currentStore.setPlaybackController(null);
        };
    }, [handleSeek, playTrackImmediately]);

    // === MEDIA SESSION API (System Controls) ===
    useEffect(() => {
        if (!currentTrack || !('mediaSession' in navigator)) return;

        const registeredActions = [];
        const setMediaActionHandler = (action, handler) => {
            try {
                navigator.mediaSession.setActionHandler(action, handler);
                registeredActions.push(action);
            } catch (error) {
                if (import.meta.env.DEV) {
                    console.debug(`[PlayerBar] Media Session action ${action} is unavailable:`, error);
                }
            }
        };
        const seekByOffset = (offset) => {
            const { currentTime: mediaCurrentTime, duration: mediaDuration } = mediaSessionSeekStateRef.current;
            if (!Number.isFinite(mediaDuration) || mediaDuration <= 0) return;
            const baseTime = Number.isFinite(mediaCurrentTime) ? mediaCurrentTime : 0;
            handleSeek(Math.min(Math.max(baseTime + offset, 0), mediaDuration));
        };

        navigator.mediaSession.metadata = new MediaMetadata({
            title: currentTrack.title || 'Unknown',
            artist: currentTrack.artist || currentTrack.channelTitle || 'Unknown',
            artwork: currentTrack.thumbnail ? [
                { src: currentTrack.thumbnail, sizes: '512x512', type: 'image/jpeg' }
            ] : []
        });

        setMediaActionHandler('play', () => {
            const audio = audioRef.current;

            if ((!audio?.src || audio?.error) && currentTrack) {
                const started = playTrackImmediately(currentTrack);
                if (started) setIsPlaying(true);
                return;
            }

            setIsPlaying(true);
        });
        setMediaActionHandler('pause', () => setIsPlaying(false));
        setMediaActionHandler('previoustrack', playPrevious);
        setMediaActionHandler('nexttrack', () => playNext(true));
        setMediaActionHandler('seekbackward', (details = {}) => {
            seekByOffset(-Math.abs(Number(details.seekOffset) || 10));
        });
        setMediaActionHandler('seekforward', (details = {}) => {
            seekByOffset(Math.abs(Number(details.seekOffset) || 10));
        });
        setMediaActionHandler('seekto', (details = {}) => {
            const { duration: mediaDuration } = mediaSessionSeekStateRef.current;
            if (!Number.isFinite(mediaDuration) || mediaDuration <= 0) return;
            const seekTime = Number(details.seekTime);
            if (!Number.isFinite(seekTime)) return;
            handleSeek(Math.min(Math.max(seekTime, 0), mediaDuration));
        });

        return () => {
            registeredActions.forEach((action) => {
                try {
                    navigator.mediaSession.setActionHandler(action, null);
                } catch (error) {
                    if (import.meta.env.DEV) {
                        console.debug(`[PlayerBar] Unable to clear Media Session action ${action}:`, error);
                    }
                }
            });
        };
    }, [
        currentTrack,
        handleSeek,
        playTrackImmediately,
        setIsPlaying,
        playPrevious,
        playNext
    ]);


    // Update playback state for OS media controls
    useEffect(() => {
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = currentTrack ? (isPlaying ? 'playing' : 'paused') : 'none';
        }
    }, [currentTrack, isPlaying]);

    useEffect(() => {
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
            return;
        }

        if (!currentTrack) {
            if (mediaSessionPositionRef.current.trackId !== null) {
                try {
                    navigator.mediaSession.setPositionState();
                } catch (error) {
                    if (import.meta.env.DEV) {
                        console.debug('[PlayerBar] Unable to clear media session position state:', error);
                    }
                }
            }

            mediaSessionPositionRef.current = {
                trackId: null,
                second: null,
                duration: null,
                playbackState: null,
            };
            return;
        }

        if (!Number.isFinite(duration) || duration <= 0) {
            return;
        }

        const position = Math.min(Math.max(Number.isFinite(currentTime) ? currentTime : 0, 0), duration);
        const second = Math.floor(position);
        const roundedDuration = Math.round(duration * 100) / 100;
        const playbackState = isPlaying ? 'playing' : 'paused';
        const previous = mediaSessionPositionRef.current;

        if (
            previous.trackId === currentTrack.id &&
            previous.second === second &&
            previous.duration === roundedDuration &&
            previous.playbackState === playbackState
        ) {
            return;
        }

        try {
            navigator.mediaSession.setPositionState({
                duration: roundedDuration,
                playbackRate: 1,
                position: Math.min(position, roundedDuration),
            });
            mediaSessionPositionRef.current = {
                trackId: currentTrack.id,
                second,
                duration: roundedDuration,
                playbackState,
            };
        } catch (error) {
            if (import.meta.env.DEV) {
                console.debug('[PlayerBar] Unable to update media session position state:', error);
            }
        }
    }, [currentTrack, currentTime, duration, isPlaying]);

    // Track availability check (needed for keyboard shortcuts and UI)
    const hasTrack = !!currentTrack;
    const hasFiniteDuration = Number.isFinite(duration) && duration > 0;
    const isPlaybackAtEnd = hasFiniteDuration && currentTime >= Math.max(0, duration - END_DISPLAY_EPSILON_SECONDS);

    const handlePlayPauseClick = useCallback(() => {
        if (!hasTrack) return;

        if (isPlaying) {
            setIsPlaying(false);
            return;
        }

        const audio = audioRef.current;
        if (!audio) {
            setIsPlaying(true);
            return;
        }

        if (isPlaybackAtEnd || audio.ended) {
            handleSeek(0);
            setIsPlaying(true);
            return;
        }

        if ((!audio.src || audio.error) && currentTrack) {
            const started = playTrackImmediately(currentTrack);
            if (started) setIsPlaying(true);
            return;
        }

        if (playLoadedAudioImmediately()) {
            return;
        }

        setIsPlaying(true);
    }, [currentTrack, handleSeek, hasTrack, isPlaybackAtEnd, isPlaying, playLoadedAudioImmediately, playTrackImmediately, setIsPlaying]);

    // === GLOBAL KEYBOARD SHORTCUTS ===
    useEffect(() => {
        const handleKeyDown = (e) => {
            const target = e.target;
            const isInteractiveTarget = target instanceof HTMLElement && (
                target.isContentEditable ||
                target.closest('a[href], button, input, select, textarea, [role="button"], [role="combobox"], [role="menuitem"], [role="slider"], [role="spinbutton"], [role="textbox"]')
            );

            if (isInteractiveTarget) {
                return;
            }

            if (e.ctrlKey || e.metaKey || e.altKey) {
                return;
            }

            switch (e.code) {
                case 'Space':
                    e.preventDefault();
                    handlePlayPauseClick();
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    if (hasTrack && Number.isFinite(duration) && duration > 0) {
                        const newTime = Math.max(0, currentTime - 5);
                        handleSeek(newTime);
                    }
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    if (hasTrack && Number.isFinite(duration) && duration > 0) {
                        const newTime = Math.min(duration, currentTime + 5);
                        handleSeek(newTime);
                    }
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    setVolume(Math.min(100, volume + 5));
                    break;
                case 'ArrowDown':
                    e.preventDefault();
                    setVolume(Math.max(0, volume - 5));
                    break;
                case 'KeyM':
                    e.preventDefault();
                    setMuted(!isMuted);
                    break;
                case 'KeyN':
                    e.preventDefault();
                    if (hasTrack) playNext(true);
                    break;
                case 'KeyP':
                    e.preventDefault();
                    if (hasTrack) playPrevious();
                    break;
                case 'KeyS':
                    e.preventDefault();
                    if (hasTrack) toggleShuffle();
                    break;
                case 'KeyR':
                    e.preventDefault();
                    if (hasTrack) toggleRepeat();
                    break;
                case 'KeyQ':
                    e.preventDefault();
                    toggleQueue();
                    break;
                default:
                    break;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [hasTrack, handlePlayPauseClick, currentTime, duration, handleSeek, volume, setVolume, isMuted, setMuted, playNext, playPrevious, toggleShuffle, toggleRepeat, toggleQueue]);

    // Local interaction state
    const [isDragging, setIsDragging] = useState(false);
    const [dragTime, setDragTime] = useState(0);
    const isDraggingRef = useRef(false);
    const dragTimeRef = useRef(0);
    const scrubContextRef = useRef({ trackId: null });
    const commitSeekRef = useRef(null);
    const clearScrubPreviewRef = useRef(null);
    const suppressRangeInputRef = useRef(false);
    const suppressRangeInputTimeoutRef = useRef(null);

    // Progress Bar Display
    const displayTime = isDragging ? dragTime : currentTime;
    const safeDisplayTime = Number.isFinite(displayTime) ? displayTime : 0;
    const progressPercent = hasFiniteDuration
        ? Math.min(Math.max((safeDisplayTime / duration) * 100, 0), 100)
        : 0;
    const isDisplayAtEnd = hasFiniteDuration && safeDisplayTime >= Math.max(0, duration - END_DISPLAY_EPSILON_SECONDS);
    const roundedDuration = hasFiniteDuration ? Math.max(1, Math.round(duration)) : 0;
    const displayPositionSecond = isDisplayAtEnd
        ? roundedDuration
        : Math.min(Math.floor(safeDisplayTime), roundedDuration);
    const isBufferingPlayback = isLoading && hasTrack && isPlaying;
    const playPauseLabel = isBufferingPlayback ? 'Pause while buffering' : isPlaying ? 'Pause' : isPlaybackAtEnd ? 'Replay current track' : 'Play';
    const currentTrackTitle = currentTrack?.title || 'current track';
    const artworkButtonLabel = hasTrack
        ? `Open now playing artwork for ${currentTrackTitle}`
        : 'No track artwork selected';
    const detailsButtonLabel = hasTrack
        ? `Open now playing details for ${currentTrackTitle}`
        : 'No track details selected';

    const clampSeekTime = useCallback((time) => {
        if (!Number.isFinite(time) || !hasFiniteDuration) return 0;
        return Math.min(Math.max(time, 0), duration);
    }, [duration, hasFiniteDuration]);

    const getSeekTimeFromClientX = useCallback((clientX, element) => {
        if (!element || !hasFiniteDuration) return safeDisplayTime;
        const bounds = element.getBoundingClientRect();
        if (!bounds.width) return safeDisplayTime;

        const ratio = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1);
        return clampSeekTime(ratio * duration);
    }, [clampSeekTime, duration, hasFiniteDuration, safeDisplayTime]);

    const previewSeek = useCallback((time) => {
        const nextTime = clampSeekTime(time);
        isDraggingRef.current = true;
        dragTimeRef.current = nextTime;
        setIsDragging(true);
        setDragTime(nextTime);
        return nextTime;
    }, [clampSeekTime]);

    const commitSeek = useCallback((time) => {
        if (!hasFiniteDuration) return;
        const nextTime = clampSeekTime(time);
        isDraggingRef.current = false;
        dragTimeRef.current = nextTime;
        setIsDragging(false);
        setDragTime(nextTime);
        handleSeek(nextTime);
    }, [clampSeekTime, handleSeek, hasFiniteDuration]);

    const clearScrubPreview = useCallback(() => {
        const fallbackTime = mediaSessionSeekStateRef.current.currentTime;
        scrubContextRef.current = { trackId: null };
        isDraggingRef.current = false;
        setIsDragging(false);
        setDragTime(Number.isFinite(fallbackTime) ? fallbackTime : 0);
    }, []);

    const allowRangeInput = useCallback(() => {
        if (suppressRangeInputTimeoutRef.current) {
            window.clearTimeout(suppressRangeInputTimeoutRef.current);
            suppressRangeInputTimeoutRef.current = null;
        }
        suppressRangeInputRef.current = false;
    }, []);

    const suppressRangeInputBriefly = useCallback(() => {
        suppressRangeInputRef.current = true;
        if (suppressRangeInputTimeoutRef.current) {
            window.clearTimeout(suppressRangeInputTimeoutRef.current);
        }
        suppressRangeInputTimeoutRef.current = window.setTimeout(() => {
            suppressRangeInputRef.current = false;
            suppressRangeInputTimeoutRef.current = null;
        }, 200);
    }, []);

    useEffect(() => {
        return () => {
            allowRangeInput();
        };
    }, [allowRangeInput]);

    useEffect(() => {
        isDraggingRef.current = isDragging;
    }, [isDragging]);

    useEffect(() => {
        commitSeekRef.current = commitSeek;
        clearScrubPreviewRef.current = clearScrubPreview;
    }, [clearScrubPreview, commitSeek]);

    const handleScrubPointerDown = useCallback((event) => {
        if (!hasFiniteDuration) return;
        allowRangeInput();
        scrubContextRef.current = getActiveScrubContext();
        setPointerCaptureSafely(event.currentTarget, event.pointerId);
        previewSeek(getSeekTimeFromClientX(event.clientX, event.currentTarget));
    }, [allowRangeInput, getSeekTimeFromClientX, hasFiniteDuration, previewSeek]);

    const handleScrubPointerMove = useCallback((event) => {
        if (!isDraggingRef.current || !hasFiniteDuration) return;
        if (!scrubContextsMatch(scrubContextRef.current, getActiveScrubContext())) {
            suppressRangeInputBriefly();
            clearScrubPreview();
            return;
        }
        previewSeek(getSeekTimeFromClientX(event.clientX, event.currentTarget));
    }, [clearScrubPreview, getSeekTimeFromClientX, hasFiniteDuration, previewSeek, suppressRangeInputBriefly]);

    const handleScrubPointerUp = useCallback((event) => {
        if (!isDraggingRef.current || !hasFiniteDuration) return;
        releasePointerCaptureSafely(event.currentTarget, event.pointerId);
        if (!scrubContextsMatch(scrubContextRef.current, getActiveScrubContext())) {
            suppressRangeInputBriefly();
            clearScrubPreview();
            return;
        }
        scrubContextRef.current = { trackId: null };
        suppressRangeInputBriefly();
        commitSeek(getSeekTimeFromClientX(event.clientX, event.currentTarget));
    }, [clearScrubPreview, commitSeek, getSeekTimeFromClientX, hasFiniteDuration, suppressRangeInputBriefly]);

    const handleScrubPointerCancel = useCallback(() => {
        clearScrubPreview();
    }, [clearScrubPreview]);

    const handleScrubBlur = useCallback(() => {
        clearScrubPreview();
    }, [clearScrubPreview]);

    const handleProgressInput = useCallback((event) => {
        if (suppressRangeInputRef.current) return;

        const nextTime = Number(event.currentTarget.value);
        if (isDraggingRef.current || scrubContextRef.current.trackId) {
            if (!scrubContextsMatch(scrubContextRef.current, getActiveScrubContext())) {
                suppressRangeInputBriefly();
                clearScrubPreview();
                return;
            }
            return;
        }

        commitSeek(nextTime);
    }, [clearScrubPreview, commitSeek, suppressRangeInputBriefly]);

    useEffect(() => {
        const finishScrub = () => {
            if (!isDraggingRef.current) return;

            if (!scrubContextsMatch(scrubContextRef.current, getActiveScrubContext())) {
                suppressRangeInputBriefly();
                clearScrubPreviewRef.current?.();
                return;
            }

            scrubContextRef.current = { trackId: null };
            suppressRangeInputBriefly();
            commitSeekRef.current?.(dragTimeRef.current);
        };

        const cancelScrub = () => {
            if (!isDraggingRef.current) return;
            clearScrubPreviewRef.current?.();
        };

        window.addEventListener('pointerup', finishScrub);
        window.addEventListener('pointercancel', cancelScrub);
        window.addEventListener('blur', cancelScrub);

        return () => {
            window.removeEventListener('pointerup', finishScrub);
            window.removeEventListener('pointercancel', cancelScrub);
            window.removeEventListener('blur', cancelScrub);
        };
    }, [suppressRangeInputBriefly]);

    useEffect(() => {
        if (isDraggingRef.current || scrubContextRef.current.trackId) {
            suppressRangeInputBriefly();
        }
        clearScrubPreview();
    }, [clearScrubPreview, currentTrack?.id, suppressRangeInputBriefly]);

    const handleProgressKeyDown = useCallback((event) => {
        if (!hasFiniteDuration) return;

        const seekKeys = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
        if (!seekKeys.includes(event.key)) return;

        event.preventDefault();
        allowRangeInput();

        const baseTime = isDragging ? dragTime : currentTime;
        const nextTimeByKey = {
            ArrowLeft: baseTime - 5,
            ArrowRight: baseTime + 5,
            Home: 0,
            End: duration,
            PageUp: baseTime + 30,
            PageDown: baseTime - 30,
        };

        commitSeek(nextTimeByKey[event.key]);
    }, [allowRangeInput, commitSeek, currentTime, dragTime, duration, hasFiniteDuration, isDragging]);

    const clampVolume = useCallback((nextVolume) => {
        if (!Number.isFinite(nextVolume)) return volume;
        return Math.min(Math.max(nextVolume, 0), 100);
    }, [volume]);

    const applyVolume = useCallback((nextVolume) => {
        const clampedVolume = clampVolume(nextVolume);
        setVolume(clampedVolume);
        if (isMuted && clampedVolume > 0) {
            setMuted(false);
        }
    }, [clampVolume, isMuted, setMuted, setVolume]);

    const handleVolumeInput = useCallback((event) => {
        applyVolume(Number(event.currentTarget.value));
    }, [applyVolume]);

    const handleVolumeKeyDown = useCallback((event) => {
        const volumeKeys = ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown'];
        if (!volumeKeys.includes(event.key)) return;

        event.preventDefault();

        const currentVolume = Number(event.currentTarget.value);
        const baseVolume = Number.isFinite(currentVolume) ? currentVolume : volume;
        const nextVolumeByKey = {
            ArrowLeft: baseVolume - 5,
            ArrowDown: baseVolume - 5,
            ArrowRight: baseVolume + 5,
            ArrowUp: baseVolume + 5,
            Home: 0,
            End: 100,
            PageUp: baseVolume + 10,
            PageDown: baseVolume - 10,
        };

        applyVolume(nextVolumeByKey[event.key]);
    }, [applyVolume, volume]);

    // Use the store's full screen state exactly like App.jsx does
    const isImmersive = isFullScreen || currentView === 'playing';

    return (
        <div className={`relative w-full min-h-[152px] sm:min-h-[100px] md:h-[100px] z-[1000] flex items-start sm:items-center px-3 pt-1 sm:pt-0 pb-4 sm:pb-0 md:px-6 flex-shrink-0 transition-all duration-[700ms] ease-in-out ${isImmersive ? 'bg-transparent border-t-0 immersive-player-blend' : 'bg-[#000000] border-t border-white/10'}`}>

            {/* Hidden Audio Element */}
            <audio
                aria-hidden="true"
                tabIndex="-1"
                ref={audioRef}
                onTimeUpdate={handleTimeUpdate}
                onEnded={handleEnded}
                onCanPlay={handleCanPlay}
                onSeeked={handleSeeked}
                onWaiting={handleWaiting}
                onStalled={handleWaiting}
                onPlay={handlePlayingEvent}
                onPlaying={handlePlayingEvent}
                onLoadedMetadata={handleLoadedMetadata}
                onError={handleError}
                loop={repeatMode === 'one'}
            >
                <track
                    kind="captions"
                    src="data:text/vtt;charset=utf-8,WEBVTT%0A"
                    srcLang="en"
                    label="No captions available"
                />
            </audio>

            {/* 1. Left: Track Info (300px fixed) */}
            <div className="flex-1 sm:flex-none sm:w-[220px] md:w-[300px] flex items-center gap-3 md:gap-4 min-w-0">
                {/* Album Art - Clickable to open Now Playing */}
                <button
                    type="button"
                    aria-label={artworkButtonLabel}
                    disabled={!hasTrack}
                    className="w-[48px] h-[48px] md:w-[56px] md:h-[56px] bg-[#222] rounded shadow-lg relative group overflow-hidden flex-shrink-0 border border-white/10 cursor-pointer hover:border-white/20 transition-all duration-300 disabled:cursor-default"
                    onClick={() => hasTrack && setCurrentView('playing')}
                >
                    {hasTrack && currentTrack.thumbnail ? (
                        <img src={currentTrack.thumbnail} className="w-full h-full object-cover transition-all duration-500" alt="Art" />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center text-gray-500"><FiMusic /></div>
                    )}
                </button>

                <button
                    type="button"
                    aria-label={detailsButtonLabel}
                    disabled={!hasTrack}
                    className="min-h-[44px] min-w-[44px] flex flex-col justify-center overflow-hidden cursor-pointer group/details text-left disabled:cursor-default"
                    onClick={() => setCurrentView('playing')}
                >
                    <span className="text-white text-sm font-medium hover:underline truncate block transition-all duration-[300ms]">
                        {hasTrack ? (currentTrack.title || 'No Track') : 'Welcome to UTOPIA'}
                    </span>
                    <span className="text-gray-400 text-xs hover:text-white hover:underline truncate block transition-all duration-[300ms]">
                        {hasTrack ? (currentTrack.artist || 'Unknown Artist') : 'Select a track to play'}
                    </span>
                </button>
            </div>

            {/* 2. Center: Controls (Flex 1) */}
            <div className={`flex-none sm:flex-1 flex flex-col items-center justify-center max-w-[722px] mx-0 sm:mx-auto px-1 sm:px-2 md:px-4 min-w-0 ${!hasTrack ? 'opacity-50 pointer-events-none' : ''}`}>
                {/* Buttons */}
                <div className="flex items-center gap-[4px] sm:gap-[24px] mb-0 sm:mb-[4px]">
                    {/* Shuffle Button with Glow/Dot */}
                    <button
                        type="button"
                        aria-label={isShuffling ? 'Turn shuffle off' : 'Turn shuffle on'}
                        aria-pressed={isShuffling}
                        onClick={toggleShuffle}
                        className={`hidden sm:flex w-[44px] h-[44px] items-center justify-center relative group transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50 ${isShuffling
                            ? 'text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.4)]' // White glow for active
                            : 'text-[#b3b3b3] hover:text-white'
                            }`}
                        title="Shuffle"
                        disabled={!hasTrack}
                    >
                        <FiShuffle size={22} className={isShuffling ? 'stroke-[2px]' : ''} />
                        {isShuffling && (
                            <div className={activeControlIndicatorClass} aria-hidden="true" />
                        )}
                    </button>

                    <button type="button" aria-label="Previous track" onClick={playPrevious} className="w-[44px] h-[44px] flex items-center justify-center text-[#b3b3b3] hover:text-white transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50" title="Previous" disabled={!hasTrack}>
                        <FiSkipBack size={24} className="fill-current" />
                    </button>

                    <button
                        type="button"
                        aria-label={playPauseLabel}
                        aria-busy={isBufferingPlayback}
                        className="w-[48px] h-[48px] bg-white rounded-full flex items-center justify-center hover:scale-105 transition-all duration-[400ms] cubic-bezier(0.34, 1.56, 0.64, 1) hover:bg-[#f0f0f0] shadow-lg shadow-white/10 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100"
                        onClick={handlePlayPauseClick}
                        disabled={!hasTrack}
                    >
                        {isBufferingPlayback ? (
                            <>
                                <output className="sr-only" aria-live="polite">Buffering audio</output>
                                <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" aria-hidden="true"></div>
                            </>
                        ) : isPlaying ? (
                            <FiPause size={24} className="text-black fill-current" />
                        ) : (
                            <FiPlay size={24} className="text-black fill-current ml-1" />
                        )}
                    </button>

                    <button type="button" aria-label="Next track" onClick={() => playNext(true)} className="w-[44px] h-[44px] flex items-center justify-center text-[#b3b3b3] hover:text-white transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50" title="Next" disabled={!hasTrack}>
                        <FiSkipForward size={24} className="fill-current" />
                    </button>

                    {/* Repeat Button with Glow/Dot */}
                    <button
                        type="button"
                        aria-label={repeatMode === 'off' ? 'Turn repeat on' : repeatMode === 'one' ? 'Repeat one track' : 'Repeat all tracks'}
                        aria-pressed={repeatMode !== 'off'}
                        onClick={toggleRepeat}
                        className={`hidden sm:flex w-[44px] h-[44px] items-center justify-center relative group transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50 ${repeatMode !== 'off'
                            ? 'text-white'
                            : 'text-[#b3b3b3] hover:text-white'
                            }`}
                        title="Repeat"
                        disabled={!hasTrack}
                    >
                        {repeatMode === 'one' ? (
                            <div className="relative flex items-center justify-center">
                                <FiRepeat size={24} className="stroke-[2px]" />
                                <span className="absolute text-[10px] font-black leading-none text-white pb-[0.5px]">1</span>
                            </div>
                        ) : (
                            <div className="relative flex items-center justify-center">
                                <FiRepeat size={24} className={repeatMode === 'all' ? 'stroke-[2px]' : ''} />
                            </div>
                        )}
                        {repeatMode !== 'off' && (
                            <div className={activeControlIndicatorClass} aria-hidden="true" />
                        )}
                    </button>
                </div>

                <div className="flex sm:hidden items-center justify-center gap-2">
                    <button
                        type="button"
                        aria-label={isShuffling ? 'Turn shuffle off' : 'Turn shuffle on'}
                        aria-pressed={isShuffling}
                        onClick={toggleShuffle}
                        className={`w-[44px] h-[44px] flex items-center justify-center relative group transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50 ${isShuffling
                            ? 'text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.4)]'
                            : 'text-[#b3b3b3] hover:text-white'
                            }`}
                        title="Shuffle"
                        disabled={!hasTrack}
                    >
                        <FiShuffle size={20} className={isShuffling ? 'stroke-[2px]' : ''} />
                        {isShuffling && (
                            <div className={activeControlIndicatorClass} aria-hidden="true" />
                        )}
                    </button>

                    <button
                        type="button"
                        aria-label={repeatMode === 'off' ? 'Turn repeat on' : repeatMode === 'one' ? 'Repeat one track' : 'Repeat all tracks'}
                        aria-pressed={repeatMode !== 'off'}
                        onClick={toggleRepeat}
                        className={`w-[44px] h-[44px] flex items-center justify-center relative group transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) disabled:cursor-not-allowed disabled:opacity-50 ${repeatMode !== 'off'
                            ? 'text-white'
                            : 'text-[#b3b3b3] hover:text-white'
                            }`}
                        title="Repeat"
                        disabled={!hasTrack}
                    >
                        {repeatMode === 'one' ? (
                            <div className="relative flex items-center justify-center">
                                <FiRepeat size={22} className="stroke-[2px]" />
                                <span className="absolute text-[10px] font-black leading-none text-white pb-[0.5px]">1</span>
                            </div>
                        ) : (
                            <div className="relative flex items-center justify-center">
                                <FiRepeat size={22} className={repeatMode === 'all' ? 'stroke-[2px]' : ''} />
                            </div>
                        )}
                        {repeatMode !== 'off' && (
                            <div className={activeControlIndicatorClass} aria-hidden="true" />
                        )}
                    </button>
                </div>

                {/* Progress Bar with Outfit Med 500 Font */}
                <div className="absolute left-3 right-3 bottom-1 flex items-center gap-[8px] text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tracking-wide sm:static sm:w-full">
                    <span className="min-w-[40px] max-w-[64px] text-right tabular-nums">{formatPositionTime(safeDisplayTime, duration)}</span>

                    <div
                        className="flex-1 h-[44px] cursor-pointer group relative rounded-full focus-within:ring-2 focus-within:ring-white/60 focus-within:ring-offset-2 focus-within:ring-offset-black"
                        onPointerDown={handleScrubPointerDown}
                        onPointerMove={handleScrubPointerMove}
                        onPointerUp={handleScrubPointerUp}
                        onPointerCancel={handleScrubPointerCancel}
                    >
                        <div className="absolute left-0 right-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/40 overflow-hidden transition-all duration-[300ms] group-active:h-1.5">

                            <div
                                className="absolute top-0 left-0 bottom-0 bg-white rounded-full transition-all duration-75 ease-out group-hover:bg-white"
                                style={{ width: `${progressPercent}%` }}
                            />
                        </div>
                        <div
                            className="absolute top-1/2 w-[12px] h-[12px] bg-white rounded-full shadow opacity-100 md:opacity-0 md:group-hover:opacity-100 group-focus-within:opacity-100 transition-all duration-[300ms] -translate-x-1/2 -translate-y-1/2"
                            style={{ left: `${progressPercent}%` }}
                            aria-hidden="true"
                        />

                        <input
                            type="range"
                            aria-label="Playback position"
                            min={0}
                            max={hasFiniteDuration ? duration : 100}
                            step="0.01"
                            value={safeDisplayTime}
                            disabled={!hasTrack || !hasFiniteDuration}
                            onChange={handleProgressInput}
                            onInput={handleProgressInput}
                            onKeyDown={handleProgressKeyDown}
                            onBlur={handleScrubBlur}
                            aria-valuemin={0}
                            aria-valuemax={roundedDuration}
                            aria-valuenow={displayPositionSecond}
                            aria-valuetext={`${formatPositionTime(safeDisplayTime, duration)} of ${hasFiniteDuration ? formatDurationTime(duration) : 'unknown duration'}`}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20"
                        />
                    </div>

                    <span className="min-w-[40px] max-w-[64px] tabular-nums">{formatDurationTime(duration)}</span>
                </div>
            </div>

            <div className="hidden lg:flex w-[204px] xl:w-[340px] items-center justify-end gap-[8px]">
                {currentTrack && <SongMenu track={currentTrack} variant="player" icon={FiMoreVertical} />}
                <button type="button" aria-label={showQueue ? 'Hide queue' : 'Show queue'} aria-expanded={showQueue} aria-pressed={showQueue} onClick={toggleQueue} className={`w-[44px] h-[44px] min-w-[44px] flex-shrink-0 flex items-center justify-center rounded-full transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) ${showQueue || queue.length > 0 ? 'text-white' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}>
                    <FiList size={18} />
                </button>
                <button
                    type="button"
                    aria-label={currentView === 'lyrics' ? 'Exit lyrics view' : 'Open lyrics'}
                    aria-pressed={currentView === 'lyrics'}
                    onClick={() => {
                        if (currentView === 'lyrics') {
                            useStore.getState().goBack();
                        } else {
                            setCurrentView('lyrics');
                        }
                    }}
                    className={`w-[44px] h-[44px] min-w-[44px] flex-shrink-0 flex items-center justify-center rounded-full transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) ${currentView === 'lyrics' ? 'text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.6)] bg-white/10' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
                    title="Lyrics"
                >
                    <FiFileText size={18} />
                </button>

                <button
                    type="button"
                    aria-label={isFullScreen ? 'Exit full screen' : 'Enter full screen'}
                    aria-pressed={isFullScreen}
                    onClick={toggleFullScreen}
                    className={`w-[44px] h-[44px] min-w-[44px] flex-shrink-0 flex items-center justify-center rounded-full transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) ${isFullScreen ? 'text-white' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
                    title={isFullScreen ? "Exit Full Screen" : "Full Screen"}
                >
                    {isFullScreen ? <FiMinimize size={18} /> : <FiMaximize size={18} />}
                </button>

                <div className="hidden xl:flex w-[128px] flex-shrink-0 items-center gap-[8px] group relative">
                    <button type="button" aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'} aria-pressed={isMuted || volume === 0} onClick={() => setMuted(!isMuted)} className="w-[44px] h-[44px] min-w-[44px] flex-shrink-0 flex items-center justify-center rounded-full hover:bg-white/5">
                        {isMuted || volume === 0 ? <FiVolumeX size={18} className="text-gray-400" /> : <FiVolume2 size={18} className="text-gray-400" />}
                    </button>

                    <div className="flex-1 h-[44px] cursor-pointer relative rounded-full focus-within:ring-2 focus-within:ring-white/60 focus-within:ring-offset-2 focus-within:ring-offset-black">
                        <div className="absolute left-0 right-0 top-1/2 h-1 -translate-y-1/2 bg-gray-600 rounded-full overflow-hidden">
                            <div
                                className="absolute top-0 left-0 bottom-0 bg-white rounded-full group-hover:bg-white transition-colors"
                                style={{ width: `${isMuted ? 0 : volume}%` }}
                            />
                        </div>
                        <input
                            type="range"
                            aria-label="Volume"
                            min={0}
                            max={100}
                            value={volume}
                            onChange={handleVolumeInput}
                            onInput={handleVolumeInput}
                            onKeyDown={handleVolumeKeyDown}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={volume}
                            aria-valuetext={isMuted ? `Muted, volume set to ${volume}%` : `${volume}% volume`}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                    </div>
                </div>
            </div>

        </div>
    );
};

export default PlayerBar;
