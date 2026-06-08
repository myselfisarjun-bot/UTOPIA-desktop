import { useEffect, useRef, useState, useCallback } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { API_BASE, appendApiAuthToken, prefetchStreamUrls } from '../utils/api';
import { getRemotePlaybackErrorMessage } from './playbackErrors';
import {
    shouldApplyAsyncPlaybackResult,
    shouldKeepPendingImmediatePlayback,
    shouldPauseUnexpectedPlayback,
    shouldRunScheduledPlaybackSkip,
} from './playbackStateGuards';

const isLocalTrack = (track) => Boolean(track?.isLocal);
const getLocalTrackUrl = (track) => typeof track?.url === 'string' ? track.url : '';
const isRecoverableMediaLoadFailure = (error) => {
    const message = String(error?.message || '').toLowerCase();
    return message.includes('failed to load') || message.includes('no supported source');
};
const isRateLimitPlaybackError = (message) => {
    const normalized = String(message || '').toLowerCase();
    return normalized.includes('429') ||
        normalized.includes('rate limit') ||
        normalized.includes('too many requests') ||
        normalized.includes('quota');
};

/**
 * usePlayback Hook - Comprehensive Audio Playback Controller
 *
 * Features ported from Player.jsx:
 * - Stall detection and recovery (15s timeout, 3 retries)
 * - Track prewarming (prefetch next 3 tracks)
 * - Settings reactivity (quality, normalize)
 * - Seek with time-based stream reload
 * - requestAnimationFrame-based fade (replaces setInterval)
 */
export const usePlayback = (audioRef) => {
    const {
        currentTrack,
        isPlaying,
        setIsPlaying,
        volume,
        isMuted,
        playNext,
        repeatMode,
        settings,
        setProgress,
        updateTrackDuration,
        queue,
        currentIndex,
        playbackVersion,
        showToast,
        recordPlayStart,
        recordPlayEnd
    } = useStore(useShallow(state => ({
        currentTrack: state.currentTrack,
        isPlaying: state.isPlaying,
        setIsPlaying: state.setIsPlaying,
        volume: state.volume,
        isMuted: state.isMuted,
        playNext: state.playNext,
        repeatMode: state.repeatMode,
        settings: state.settings,
        setProgress: state.setProgress,
        updateTrackDuration: state.updateTrackDuration,
        queue: state.queue,
        currentIndex: state.currentIndex,
        playbackVersion: state.playbackVersion,
        showToast: state.showToast,
        recordPlayStart: state.recordPlayStart,
        recordPlayEnd: state.recordPlayEnd,
    })));

    // Local UI State
    const [duration, setDuration] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);

    // === REFS FOR STATE MANAGEMENT ===

    // Track Loading
    const loadedTrackIdRef = useRef(null);
    const loadedPlaybackVersionRef = useRef(0);
    const loadedSettingsRef = useRef({ quality: null, normalize: null });

    // Stall Recovery
    const stallTimeoutRef = useRef(null);
    const retryCountRef = useRef(0);
    const lastPositionRef = useRef(0);
    const isRecoveringRef = useRef(false);
    const rateLimitBackoffRef = useRef(0); // Exponential backoff for 429 errors

    // Seeking
    const seekOffsetRef = useRef(0);
    const isSeekingRef = useRef(false);
    const seekTargetTimeRef = useRef(0);
    const seekRequestIdRef = useRef(0);
    const seekRecoveryRef = useRef({ time: 0, offset: 0 });
    const suppressEndedRef = useRef({ trackId: null, until: 0 });
    const suppressTimeUpdateRef = useRef({ trackId: null, until: 0 });

    // Fade Animation
    const fadeFrameRef = useRef(null);
    const progressFrameRef = useRef(null);
    const lastPublishedTimeRef = useRef(0);
    const sourceEventCleanupsRef = useRef([]);

    // Duration
    const durationRef = useRef(0);

    // isPlaying ref (to access current value without triggering effect re-run)
    const isPlayingRef = useRef(isPlaying);
    const lastPolicyBlockToastRef = useRef(0);
    const lastStreamErrorToastRef = useRef(0);

    // === CONSTANTS ===
    const FADE_DURATION_MS = 400;
    const MAX_RETRIES = 3;
    const STALL_TIMEOUT_MS = 15000; // 15 seconds before recovery attempt
    const END_SEEK_EPSILON_SECONDS = 0.25;

    // === HELPER: Parse Duration String ===
    const parseDurationString = (dur) => {
        if (typeof dur === 'number') return dur;
        if (typeof dur !== 'string') return 0;

        const parts = dur.split(':').map(Number);
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        return parseInt(dur, 10) || 0;
    };

    const getFiniteDuration = (durationValue) => {
        const parsedDuration = parseDurationString(durationValue);
        return Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 0;
    };

    const buildStreamUrl = useCallback((trackId, quality, normalize, extraParams = {}) => {
        const params = new URLSearchParams({
            url: `https://www.youtube.com/watch?v=${trackId}`,
            quality,
            normalize: String(normalize)
        });

        Object.entries(extraParams).forEach(([key, value]) => {
            if (value !== undefined && value !== null) {
                params.set(key, String(value));
            }
        });

        appendApiAuthToken(params);

        return `${API_BASE}/mp3?${params.toString()}`;
    }, []);

    const clearSourceEventListeners = useCallback(() => {
        const cleanups = sourceEventCleanupsRef.current.splice(0);
        cleanups.forEach((cleanup) => {
            try {
                cleanup();
            } catch (error) {
                if (import.meta.env.DEV) {
                    console.debug('[usePlayback] Unable to clear stale audio listener:', error);
                }
            }
        });
    }, []);

    const registerSourceEventListener = useCallback((audio, eventName, listener) => {
        if (!audio) return () => {};

        let isRegistered = true;
        const cleanup = () => {
            if (!isRegistered) return;
            isRegistered = false;
            audio.removeEventListener(eventName, listener);
            sourceEventCleanupsRef.current = sourceEventCleanupsRef.current.filter(item => item !== cleanup);
        };

        audio.addEventListener(eventName, listener);
        sourceEventCleanupsRef.current.push(cleanup);
        return cleanup;
    }, []);

    const releaseAudioSourceBeforeSourceSwap = useCallback((audio, reason) => {
        if (!audio) return;

        clearSourceEventListeners();

        try {
            audio.pause();
        } catch (error) {
            if (import.meta.env.DEV) {
                console.debug(`[usePlayback] Unable to pause audio before ${reason}:`, error);
            }
        }

        try {
            if (audio.currentTime !== 0) {
                audio.currentTime = 0;
            }
        } catch (error) {
            if (import.meta.env.DEV) {
                console.debug(`[usePlayback] Unable to reset audio clock before ${reason}:`, error);
            }
        }

        try {
            audio.removeAttribute('src');
            audio.load();
        } catch (error) {
            if (import.meta.env.DEV) {
                console.debug(`[usePlayback] Unable to release audio source before ${reason}:`, error);
            }
        }
    }, [clearSourceEventListeners]);

    // === HELPER: Clear Stall Timeout ===
    const clearStallTimeout = useCallback(() => {
        if (stallTimeoutRef.current) {
            clearTimeout(stallTimeoutRef.current);
            stallTimeoutRef.current = null;
        }
    }, []);

    const publishPlaybackTime = useCallback((time, { force = false } = {}) => {
        const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;

        if (!force && Math.abs(safeTime - lastPublishedTimeRef.current) < 0.05) {
            return;
        }

        lastPublishedTimeRef.current = safeTime;
        setCurrentTime(safeTime);
        setProgress(safeTime);
    }, [setProgress]);

    const stopProgressTicker = useCallback(() => {
        if (progressFrameRef.current) {
            cancelAnimationFrame(progressFrameRef.current);
            progressFrameRef.current = null;
        }
    }, []);

    const tickProgress = useCallback(() => {
        const audio = audioRef.current;

        if (!audio || audio.paused || !isPlayingRef.current || isSeekingRef.current) {
            progressFrameRef.current = null;
            return;
        }

        const time = audio.currentTime + seekOffsetRef.current;
        publishPlaybackTime(time);
        lastPositionRef.current = audio.currentTime;
        progressFrameRef.current = requestAnimationFrame(tickProgress);
    }, [audioRef, publishPlaybackTime]);

    const startProgressTicker = useCallback(() => {
        if (progressFrameRef.current) return;
        progressFrameRef.current = requestAnimationFrame(tickProgress);
    }, [tickProgress]);

    const syncPlaybackClockFromAudio = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const time = audio.currentTime + seekOffsetRef.current;
        publishPlaybackTime(time, { force: true });
        lastPositionRef.current = audio.currentTime;

        if (!audio.paused && isPlayingRef.current && !isSeekingRef.current) {
            startProgressTicker();
        }
    }, [audioRef, publishPlaybackTime, startProgressTicker]);

    // Keep isPlayingRef in sync with isPlaying state
    useEffect(() => {
        isPlayingRef.current = isPlaying;
    }, [isPlaying]);

    useEffect(() => {
        const handleForegroundSync = () => {
            syncPlaybackClockFromAudio();
        };

        const unsubscribeSystemLifecycle = window.electronAPI?.onSystemLifecycle?.((event) => {
            if (
                event?.type === 'lock-screen' ||
                event?.type === 'unlock-screen' ||
                event?.type === 'suspend' ||
                event?.type === 'resume'
            ) {
                syncPlaybackClockFromAudio();
            }
        });

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                syncPlaybackClockFromAudio();
            }
        };

        window.addEventListener('focus', handleForegroundSync);
        window.addEventListener('pageshow', handleForegroundSync);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.removeEventListener('focus', handleForegroundSync);
            window.removeEventListener('pageshow', handleForegroundSync);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            if (typeof unsubscribeSystemLifecycle === 'function') {
                unsubscribeSystemLifecycle();
            }
        };
    }, [syncPlaybackClockFromAudio]);

    const handlePlayFailure = useCallback((error, context) => {
        if (error.name === 'AbortError') return;

        setIsLoading(false);
        setIsPlaying(false);

        const policyBlocked = error.name === 'NotAllowedError' ||
            error.message?.includes("user didn't interact");

        if (policyBlocked) {
            const now = Date.now();
            if (now - lastPolicyBlockToastRef.current > 1500) {
                showToast('Could not start playback. Try again.', 'error');
                lastPolicyBlockToastRef.current = now;
            }
            return;
        }

        console.warn(`[usePlayback] ${context} failed:`, error.message);
    }, [setIsPlaying, showToast]);

    const showStreamErrorToast = useCallback((message) => {
        if (!message) return;

        const now = Date.now();
        if (now - lastStreamErrorToastRef.current > 1500) {
            showToast(message, 'error');
            lastStreamErrorToastRef.current = now;
        }
    }, [showToast]);

    const handleImmediatePlayFailure = useCallback((error, track, streamUrl, context) => {
        const audio = audioRef.current;
        const requestedPlayback = useStore.getState().isPlaying;
        const activeSource = audio?.currentSrc || audio?.src || '';
        const isCurrentTrack = loadedTrackIdRef.current === track?.id;
        const isCurrentSource = Boolean(streamUrl) && activeSource === streamUrl;

        if (error.name !== 'AbortError') {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                setIsLoading(false);
                setIsPlaying(false);
                isPlayingRef.current = false;
                showStreamErrorToast(getRemotePlaybackErrorMessage({
                    isOffline: true,
                    isRateLimited: false,
                    willSkip: false,
                }));
                return;
            }

            if (requestedPlayback && isCurrentTrack && isCurrentSource && isRecoverableMediaLoadFailure(error)) {
                return;
            }

            handlePlayFailure(error, context);
            return;
        }

        return;
    }, [audioRef, handlePlayFailure, setIsPlaying, showStreamErrorToast]);

    const playTrackImmediately = useCallback((track) => {
        const audio = audioRef.current;
        if (!track?.id || !audio) return false;

        const state = useStore.getState();
        const currentQuality = state.settings?.audioQuality || settings?.audioQuality || 'high';
        const currentNormalize = state.settings?.normalizeVolume ?? settings?.normalizeVolume ?? false;
        const localStreamUrl = getLocalTrackUrl(track);
        const isLocal = isLocalTrack(track);
        const requestedPlaybackVersion = state.playbackVersion || 0;
        const hasPlaybackRequestChanged = loadedPlaybackVersionRef.current !== requestedPlaybackVersion;
        const hasTrackChanged = loadedTrackIdRef.current !== track.id || hasPlaybackRequestChanged;
        const shouldResetPlaybackClock = hasTrackChanged || Boolean(audio.error);
        const streamUrl = isLocal ? localStreamUrl : buildStreamUrl(track.id, currentQuality, currentNormalize);

        if (isLocal && !streamUrl) {
            showToast('Local track unavailable. Re-add file.', 'error');
            setIsPlaying(false);
            return false;
        }

        setIsLoading(true);
        isPlayingRef.current = true;
        loadedTrackIdRef.current = track.id;
        loadedPlaybackVersionRef.current = requestedPlaybackVersion;
        loadedSettingsRef.current = { quality: currentQuality, normalize: currentNormalize };

        if (shouldResetPlaybackClock) {
            seekRequestIdRef.current += 1;
            isSeekingRef.current = false;
            seekRecoveryRef.current = { time: 0, offset: 0 };
            publishPlaybackTime(0, { force: true });
            seekOffsetRef.current = 0;
            retryCountRef.current = 0;

            const metaDuration = getFiniteDuration(track.duration);
            durationRef.current = metaDuration;
            setDuration(durationRef.current);

            if (hasTrackChanged) {
                recordPlayStart(track.id, metaDuration);
            }
        }

        const onLoadedData = () => {
            if (
                loadedTrackIdRef.current === track.id &&
                loadedPlaybackVersionRef.current === requestedPlaybackVersion
            ) {
                setIsLoading(false);
                if (isPlayingRef.current) {
                    audio.play().catch(e => {
                        handleImmediatePlayFailure(e, track, streamUrl, 'Immediate ready play');
                    });
                }
            }
            removeLoadedData();
        };

        releaseAudioSourceBeforeSourceSwap(audio, 'immediate play');
        const removeLoadedData = registerSourceEventListener(audio, 'loadeddata', onLoadedData);
        audio.src = streamUrl;
        audio.load();

        audio.play().catch(e => {
            if (e.name === 'AbortError') {
                const activeSource = audio.currentSrc || audio.src || '';
                const shouldKeepLoading = shouldKeepPendingImmediatePlayback({
                    requestedPlayback: useStore.getState().isPlaying,
                    isCurrentTrack: loadedTrackIdRef.current === track.id,
                    isCurrentSource: Boolean(streamUrl) && activeSource === streamUrl,
                });

                if (shouldKeepLoading) {
                    return;
                }
            }

            removeLoadedData();
            handleImmediatePlayFailure(e, track, streamUrl, 'Immediate play');
        });

        return true;
    }, [audioRef, buildStreamUrl, settings?.audioQuality, settings?.normalizeVolume, setIsPlaying, showToast, recordPlayStart, handleImmediatePlayFailure, registerSourceEventListener, releaseAudioSourceBeforeSourceSwap, publishPlaybackTime]);

    const playLoadedAudioImmediately = useCallback(() => {
        const audio = audioRef.current;
        if (!audio?.src || audio.error) return false;

        isPlayingRef.current = true;
        setIsPlaying(true);
        setIsLoading(true);

        audio.play().catch(error => {
            handlePlayFailure(error, 'Direct play');
        });

        return true;
    }, [audioRef, handlePlayFailure, setIsPlaying]);

    // === 1. TRACK LOADER (with settings reactivity) ===
    useEffect(() => {
        if (!currentTrack?.id || !audioRef.current) return;

        const currentQuality = settings?.audioQuality || 'high';
        const currentNormalize = settings?.normalizeVolume || false;
        const isLocal = isLocalTrack(currentTrack);

        const requestedPlaybackVersion = playbackVersion || 0;
        const hasPlaybackRequestChanged = loadedPlaybackVersionRef.current !== requestedPlaybackVersion;
        const hasTrackChanged = loadedTrackIdRef.current !== currentTrack.id || hasPlaybackRequestChanged;
        const hasSettingsChanged = !isLocal && (
            loadedSettingsRef.current.quality !== currentQuality ||
            loadedSettingsRef.current.normalize !== currentNormalize
        );

        if (!hasTrackChanged && !hasSettingsChanged) return;

        const loadTrack = () => {
            const audio = audioRef.current;

            // Build stream URL with quality and normalize params
            const streamUrl = isLocal
                ? getLocalTrackUrl(currentTrack)
                : buildStreamUrl(currentTrack.id, currentQuality, currentNormalize);

            if (isLocal && !streamUrl) {
                showToast('Local track unavailable. Re-add file.', 'error');
                setIsLoading(false);
                setIsPlaying(false);
                return;
            }

            // Remember position if only settings changed
            const resumePosition = hasTrackChanged ? 0 : audio.currentTime;

            setIsLoading(true);

            // Update tracking refs
            loadedTrackIdRef.current = currentTrack.id;
            loadedPlaybackVersionRef.current = requestedPlaybackVersion;
            loadedSettingsRef.current = { quality: currentQuality, normalize: currentNormalize };

            if (hasTrackChanged) {
                seekRequestIdRef.current += 1;
                isSeekingRef.current = false;
                publishPlaybackTime(0, { force: true });
                seekOffsetRef.current = 0;
                retryCountRef.current = 0;

                // Set initial duration from metadata
                const metaDuration = getFiniteDuration(currentTrack.duration);
                durationRef.current = metaDuration;
                setDuration(durationRef.current);

                // Record play start for recommendations
                recordPlayStart(currentTrack.id, metaDuration);
            }

            // Handle playback after audio is ready
            const onCanPlay = () => {
                // Skip if we're in a seek operation - handleSeek has its own handler
                if (isSeekingRef.current) {
                    removeCanPlay();
                    return;
                }

                if (
                    audio &&
                    loadedTrackIdRef.current === currentTrack.id &&
                    loadedPlaybackVersionRef.current === requestedPlaybackVersion
                ) {
                    setIsLoading(false);

                    // Resume position for settings change
                    if (resumePosition > 0) {
                        audio.currentTime = resumePosition;
                    }

                    // Start playback if isPlaying state is true (using ref to avoid stale closure)
                    if (isPlayingRef.current) {
                        audio.play().catch(e => {
                            handlePlayFailure(e, 'Auto-play');
                        });
                    }
                }
                removeCanPlay();
            };
            releaseAudioSourceBeforeSourceSwap(audio, hasTrackChanged ? 'track load' : 'settings reload');
            const removeCanPlay = registerSourceEventListener(audio, 'loadeddata', onCanPlay);
            audio.src = streamUrl;
            audio.load();
        };

        loadTrack();

    }, [currentTrack?.id, playbackVersion, settings?.audioQuality, settings?.normalizeVolume, buildStreamUrl, setIsPlaying, showToast, recordPlayStart, handlePlayFailure, registerSourceEventListener, releaseAudioSourceBeforeSourceSwap, publishPlaybackTime]); // Removed isPlaying - use isPlayingRef instead

    useEffect(() => {
        if (currentTrack || !audioRef.current) return;

        const audio = audioRef.current;
        clearStallTimeout();

        releaseAudioSourceBeforeSourceSwap(audio, 'track clear');

        loadedTrackIdRef.current = null;
        loadedPlaybackVersionRef.current = 0;
        loadedSettingsRef.current = { quality: null, normalize: null };
        seekOffsetRef.current = 0;
        isSeekingRef.current = false;
        seekRequestIdRef.current += 1;
        seekTargetTimeRef.current = 0;
        seekRecoveryRef.current = { time: 0, offset: 0 };
        lastPositionRef.current = 0;
        retryCountRef.current = 0;
        durationRef.current = 0;
        suppressEndedRef.current = { trackId: null, until: 0 };

        publishPlaybackTime(0, { force: true });
        setDuration(0);
        setIsLoading(false);
    }, [audioRef, clearStallTimeout, currentTrack, publishPlaybackTime, releaseAudioSourceBeforeSourceSwap]);

    // === 2. TRACK PREWARMING (prefetch next 3 tracks when gapless playback is enabled) ===
    useEffect(() => {
        if (!settings?.gaplessPlayback) return;
        if (!currentTrack?.id) return;
        if (queue.length === 0) return;

        // Get next 3 tracks from queue
        const tracksToPrewarm = queue
            .slice(currentIndex + 1, currentIndex + 4)
            .filter(track => track?.id && !isLocalTrack(track));

        if (tracksToPrewarm.length === 0) return;

        // Use standardized prefetch from API util
        prefetchStreamUrls(tracksToPrewarm.map(t => t.id), settings?.audioQuality || 'high');

    }, [currentTrack?.id, queue, currentIndex, settings?.audioQuality, settings?.gaplessPlayback]);

    // === 3. PLAY/PAUSE WITH requestAnimationFrame FADE ===
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const cancelFade = () => {
            if (fadeFrameRef.current) {
                cancelAnimationFrame(fadeFrameRef.current);
                fadeFrameRef.current = null;
            }
        };

        const animateFade = (startTime, startVol, targetVol, onComplete) => {
            const elapsed = performance.now() - startTime;
            const progress = Math.min(elapsed / FADE_DURATION_MS, 1);

            // Ease-out curve for smooth deceleration
            const eased = 1 - Math.pow(1 - progress, 2);
            audio.volume = startVol + (targetVol - startVol) * eased;

            if (progress < 1) {
                fadeFrameRef.current = requestAnimationFrame(() =>
                    animateFade(startTime, startVol, targetVol, onComplete)
                );
            } else {
                audio.volume = targetVol;
                fadeFrameRef.current = null;
                if (onComplete) onComplete();
            }
        };

        const targetVol = isMuted ? 0 : volume / 100;

        if (isPlaying) {
            cancelFade();

            if (audio.paused) {
                audio.volume = 0;
                audio.play().catch(e => {
                    handlePlayFailure(e, 'Play');
                });
            }

            // Fade in to target volume
            animateFade(performance.now(), audio.volume, targetVol, null);

        } else {
            cancelFade();

            if (!audio.paused) {
                audio.pause();
            }
        }

        return cancelFade;
    }, [isPlaying, isMuted, volume, setIsPlaying, handlePlayFailure]);

    useEffect(() => {
        if (isPlaying) {
            startProgressTicker();
            return stopProgressTicker;
        }

        stopProgressTicker();
    }, [isPlaying, startProgressTicker, stopProgressTicker]);

    // === 4. STALL RECOVERY ===
    const handleStallRecovery = useCallback(async () => {
        const audio = audioRef.current;
        if (!currentTrack || !audio) return;

        if (isLocalTrack(currentTrack)) {
            setIsLoading(false);
            isRecoveringRef.current = false;
            clearStallTimeout();
            return;
        }

        // Prevent re-entry during recovery
        if (isRecoveringRef.current) return;
        isRecoveringRef.current = true;

        retryCountRef.current++;
        console.warn(`[usePlayback] Stall recovery attempt ${retryCountRef.current}/${MAX_RETRIES}`);

        if (retryCountRef.current > MAX_RETRIES) {
            console.error('[usePlayback] Max retries exceeded, skipping track');
            retryCountRef.current = 0;
            isRecoveringRef.current = false;
            clearStallTimeout();
            playNext(true);
            return;
        }

        // Save current position for resume
        const resumePosition = lastPositionRef.current || audio.currentTime;
        const currentQuality = settings?.audioQuality || 'high';
        const currentNormalize = settings?.normalizeVolume || false;

        // Force fresh stream with cache-busting timestamp
        const streamUrl = buildStreamUrl(currentTrack.id, currentQuality, currentNormalize, { t: Date.now() });

        setIsLoading(true);

        // Resume from last position when ready
        const recoveryTrackId = currentTrack.id;
        const onCanPlay = () => {
            const liveTrackId = useStore.getState().currentTrack?.id || null;
            if (!shouldApplyAsyncPlaybackResult({ requestedTrackId: recoveryTrackId, currentTrackId: liveTrackId })) {
                isRecoveringRef.current = false;
                removeCanPlay();
                return;
            }

            if (resumePosition > 0 && audio) {
                audio.currentTime = resumePosition;
            }
            if (isPlaying && audio) {
                audio.play().catch(e => {
                    if (e.name !== 'AbortError') console.error('[usePlayback] Recovery play failed:', e);
                });
            }
            setIsLoading(false);
            isRecoveringRef.current = false;
            retryCountRef.current = 0; // Reset retries on successful recovery
            removeCanPlay();
        };

        releaseAudioSourceBeforeSourceSwap(audio, 'stall recovery');
        const removeCanPlay = registerSourceEventListener(audio, 'canplay', onCanPlay);
        audio.src = streamUrl;
        audio.load();
    }, [currentTrack, isPlaying, playNext, settings, clearStallTimeout, buildStreamUrl, registerSourceEventListener, releaseAudioSourceBeforeSourceSwap]);

    // === EVENT HANDLERS ===

    const handleCanPlay = useCallback(() => {
        setIsLoading(false);
    }, []);

    const handleSeeked = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const hasPlayableData = audio.readyState >= 3;
        if (!hasPlayableData) return;

        isSeekingRef.current = false;
        setIsLoading(false);
        clearStallTimeout();
        publishPlaybackTime(audio.currentTime + seekOffsetRef.current, { force: true });
    }, [audioRef, clearStallTimeout, publishPlaybackTime]);

    const handleWaiting = useCallback(() => {
        if (!isPlaying) return;

        // Don't start new stall timeouts during recovery or seeking
        if (isRecoveringRef.current || isSeekingRef.current) {
            setIsLoading(true);
            return;
        }

        setIsLoading(true);

        // Only start stall timer if playback actually started (prevents false positives during initial load)
        const hasStartedPlaying = audioRef.current?.currentTime > 0.5;

        if (hasStartedPlaying) {
            clearStallTimeout();
            stallTimeoutRef.current = setTimeout(() => {
                console.warn('[usePlayback] Stream stalled, attempting recovery...');
                handleStallRecovery();
            }, STALL_TIMEOUT_MS);
        }
    }, [isPlaying, clearStallTimeout, handleStallRecovery]);

    const handlePlayingEvent = useCallback(() => {
        const audio = audioRef.current;

        if (shouldPauseUnexpectedPlayback({
            wantsPlayback: isPlayingRef.current,
            audioPaused: audio?.paused,
        })) {
            audio.pause();
            setIsLoading(false);
            clearStallTimeout();
            return;
        }

        setIsLoading(false);
        clearStallTimeout();
        retryCountRef.current = 0; // Reset on successful playback
        rateLimitBackoffRef.current = 0; // Reset rate limit backoff on success
        startProgressTicker();
    }, [audioRef, clearStallTimeout, startProgressTicker]);

    const handleLoadedMetadata = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const audioDur = audio.duration;
        if (audioDur && audioDur !== Infinity && audioDur > 0) {
            durationRef.current = audioDur;
            setDuration(audioDur);

            if (currentTrack?.id) {
                updateTrackDuration(currentTrack.id, audioDur);
            }
        } else if (currentTrack?.duration) {
            const metaDur = getFiniteDuration(currentTrack.duration);
            if (metaDur > 0) {
                durationRef.current = metaDur;
                setDuration(metaDur);
            }
        }
    }, [currentTrack, updateTrackDuration]);

    const handleTimeUpdate = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;

        // Don't update time display during seeking (prevents jumps)
        if (isSeekingRef.current) return;

        const suppressedTimeUpdate = suppressTimeUpdateRef.current;
        if (
            suppressedTimeUpdate.trackId === currentTrack?.id &&
            suppressedTimeUpdate.until > Date.now()
        ) {
            return;
        }

        const time = audio.currentTime + seekOffsetRef.current;
        publishPlaybackTime(time, { force: true });

        // Track position for stall recovery
        lastPositionRef.current = audio.currentTime;

        // Dynamic duration extension for chunked streams
        const audioDur = audio.duration;
        if (audioDur && audioDur !== Infinity && audioDur > durationRef.current) {
            durationRef.current = audioDur;
            setDuration(audioDur);
        }
    }, [publishPlaybackTime]);

    const handleEnded = useCallback(() => {
        const endedSuppression = suppressEndedRef.current;
        if (
            endedSuppression.trackId === currentTrack?.id &&
            endedSuppression.until > Date.now()
        ) {
            suppressEndedRef.current = { trackId: null, until: 0 };
            return;
        }

        if (currentTrack) {
            recordPlayEnd(currentTrack.id, currentTime);
        }

        clearStallTimeout();

        if (repeatMode === 'one') {
            const audio = audioRef.current;
            if (audio) {
                audio.currentTime = 0;
                publishPlaybackTime(0, { force: true });
                audio.play().catch(error => {
                    handlePlayFailure(error, 'Repeat play');
                });
            }
        } else {
            playNext();
        }
    }, [currentTrack, currentTime, repeatMode, playNext, clearStallTimeout, recordPlayEnd, handlePlayFailure, publishPlaybackTime]);

    const handleError = useCallback((e) => {
        const audio = audioRef.current;
        const errorCode = audio?.error?.code;
        const errorMsg = audio?.error?.message || 'Unknown error';

        setIsLoading(false);
        clearStallTimeout();

        if (isLocalTrack(currentTrack)) {
            console.error('[usePlayback] Audio error on local track:', currentTrack?.id, 'Code:', errorCode, 'Message:', errorMsg);
            showToast('Local track unavailable. Re-add file.', 'error');
            setIsPlaying(false);
            return;
        }

        // Only explicit 429/rate-limit signals should enter backoff. Chromium also reports
        // transient stream interruptions as generic "Format error" media failures.
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const isRateLimited = !isOffline && isRateLimitPlaybackError(errorMsg) && rateLimitBackoffRef.current < 3;

        if (isOffline) {
            if (isSeekingRef.current) {
                const recoveryTime = Number.isFinite(seekRecoveryRef.current.time)
                    ? Math.max(0, seekRecoveryRef.current.time)
                    : 0;
                const recoveryOffset = Number.isFinite(seekRecoveryRef.current.offset)
                    ? Math.max(0, seekRecoveryRef.current.offset)
                    : 0;

                isSeekingRef.current = false;
                seekTargetTimeRef.current = recoveryTime;
                seekOffsetRef.current = recoveryOffset;
                publishPlaybackTime(recoveryTime, { force: true });
            }

            retryCountRef.current = 0;
            isRecoveringRef.current = false;
            setIsPlaying(false);
            showStreamErrorToast(getRemotePlaybackErrorMessage({
                isOffline: true,
                isRateLimited: false,
                willSkip: false,
            }));
            return;
        }

        // Try ONE retry with cache-busting before giving up (skip if rate-limited)
        if (retryCountRef.current < 1 && currentTrack?.id && !isRateLimited) {
            retryCountRef.current++;

            const currentQuality = settings?.audioQuality || 'high';
            const currentNormalize = settings?.normalizeVolume || false;
            // Add timestamp to bust cache on backend
            const freshUrl = buildStreamUrl(currentTrack.id, currentQuality, currentNormalize, { t: Date.now() });

            setIsLoading(true);

            const retryTrackId = currentTrack.id;
            const onRetryCanPlay = () => {
                const liveTrackId = useStore.getState().currentTrack?.id || null;
                if (!shouldApplyAsyncPlaybackResult({ requestedTrackId: retryTrackId, currentTrackId: liveTrackId })) {
                    removeRetryCanPlay();
                    return;
                }

                rateLimitBackoffRef.current = 0; // Reset backoff on success
                if (isPlaying) {
                    audio.play().catch(err => {
                        if (err.name !== 'AbortError') console.error('[usePlayback] Retry play failed:', err);
                    });
                }
                setIsLoading(false);
                removeRetryCanPlay();
            };
            releaseAudioSourceBeforeSourceSwap(audio, 'audio error retry');
            const removeRetryCanPlay = registerSourceEventListener(audio, 'canplay', onRetryCanPlay);
            audio.src = freshUrl;
            audio.load();
            return;
        }

        console.error('[usePlayback] Audio error on track:', currentTrack?.id, 'Code:', errorCode, 'Message:', errorMsg);
        isRecoveringRef.current = false;

        // Calculate backoff delay: 2s, 4s, 8s for consecutive failures (capped at 8s)
        const backoffDelay = isRateLimited
            ? Math.min(2000 * Math.pow(2, rateLimitBackoffRef.current), 8000)
            : 1000;

        if (isRateLimited) {
            rateLimitBackoffRef.current++;
            console.warn(`[usePlayback] Rate limited, waiting ${backoffDelay}ms before next track...`);
        }

        const liveState = useStore.getState();
        const liveQueue = Array.isArray(liveState.queue) ? liveState.queue : [];
        const liveCurrentTrack = liveState.currentTrack || currentTrack;
        const liveCurrentIndex = Number.isInteger(liveState.currentIndex) ? liveState.currentIndex : currentIndex;
        const activeQueueIndex = (
            liveCurrentIndex >= 0 &&
            liveCurrentIndex < liveQueue.length &&
            liveQueue[liveCurrentIndex]?.id === liveCurrentTrack?.id
        )
            ? liveCurrentIndex
            : liveQueue.findIndex(track => track?.id === liveCurrentTrack?.id);
        const hasQueuedSkipTarget = activeQueueIndex >= 0 && (
            activeQueueIndex < liveQueue.length - 1 ||
            (liveState.repeatMode === 'all' && liveQueue.length > 1)
        );
        const hasAutoplaySkipTarget = Boolean(
            liveState.settings?.autoPlayRecommendations &&
            Array.isArray(liveState.autoplayQueue) &&
            liveState.autoplayQueue.length > 0
        );

        showStreamErrorToast(getRemotePlaybackErrorMessage({
            isOffline: false,
            isRateLimited,
            willSkip: hasQueuedSkipTarget || hasAutoplaySkipTarget,
        }));

        // Auto-skip after delay (longer when rate-limited to let the limit window reset)
        retryCountRef.current = 0;
        const failedTrackId = currentTrack?.id || null;
        setTimeout(() => {
            const liveTrackId = useStore.getState().currentTrack?.id || null;
            if (shouldRunScheduledPlaybackSkip({ failedTrackId, currentTrackId: liveTrackId })) {
                playNext(true);
            }
        }, backoffDelay);
    }, [currentIndex, currentTrack, playNext, clearStallTimeout, showToast, isPlaying, settings, buildStreamUrl, registerSourceEventListener, releaseAudioSourceBeforeSourceSwap, setIsPlaying, showStreamErrorToast]);

    const handleSeek = useCallback((newTime) => {
        const audio = audioRef.current;
        if (!audio || !currentTrack) return;

        const parsedTrackDuration = getFiniteDuration(currentTrack.duration);
        const knownDuration = durationRef.current || (
            Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : parsedTrackDuration
        );
        const targetTime = knownDuration > 0
            ? Math.min(Math.max(newTime, 0), knownDuration)
            : Math.max(newTime, 0);
        const seekRequestId = seekRequestIdRef.current + 1;
        seekRequestIdRef.current = seekRequestId;
        const isCurrentLocalTrack = isLocalTrack(currentTrack);
        const parkPlaybackClockAtGlobalTime = (time) => {
            const audioTime = Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
            if (isCurrentLocalTrack) {
                audio.currentTime = time;
                seekOffsetRef.current = 0;
                lastPositionRef.current = time;
            } else {
                seekOffsetRef.current = Math.max(0, time - audioTime);
                lastPositionRef.current = audioTime;
            }
            publishPlaybackTime(time, { force: true });
        };
        const isExactEndSeek = knownDuration > 0 && targetTime >= knownDuration - END_SEEK_EPSILON_SECONDS;
        if (!isExactEndSeek) {
            suppressTimeUpdateRef.current = { trackId: null, until: 0 };
        }

        if (isExactEndSeek) {
            clearStallTimeout();
            isSeekingRef.current = false;
            suppressTimeUpdateRef.current = { trackId: currentTrack.id, until: Date.now() + 1000 };
            setIsLoading(false);
            publishPlaybackTime(knownDuration, { force: true });

            if (!isPlaying) {
                try {
                    parkPlaybackClockAtGlobalTime(knownDuration);
                } catch (error) {
                    if (import.meta.env.DEV) {
                        console.debug('[usePlayback] Unable to park audio at end of track:', error);
                    }
                }
                return;
            }

            try {
                suppressEndedRef.current = { trackId: currentTrack.id, until: Date.now() + 1000 };
                audio.pause();
                parkPlaybackClockAtGlobalTime(knownDuration);
                setIsPlaying(false);
                isPlayingRef.current = false;
            } catch (error) {
                suppressEndedRef.current = { trackId: null, until: 0 };
                if (import.meta.env.DEV) {
                    console.debug('[usePlayback] Unable to park playing audio at end of track:', error);
                }
            }

            if (currentTrack.id) {
                recordPlayEnd(currentTrack.id, knownDuration);
            }

            return;
        }

        if (isCurrentLocalTrack) {
            audio.currentTime = targetTime;
            publishPlaybackTime(targetTime, { force: true });
            return;
        }

        // Remote streams can advertise finite/seekable ranges even when currentTime
        // snaps back, so remote seeks always request a stream at the target.
        seekRecoveryRef.current = {
            time: lastPublishedTimeRef.current,
            offset: seekOffsetRef.current,
        };
        isSeekingRef.current = true;
        seekTargetTimeRef.current = targetTime;
        publishPlaybackTime(targetTime, { force: true }); // Show target immediately
        setIsLoading(true);

        seekOffsetRef.current = targetTime;

        const currentQuality = settings?.audioQuality || 'high';
        const currentNormalize = settings?.normalizeVolume || false;
        const seekStreamUrl = buildStreamUrl(currentTrack.id, currentQuality, currentNormalize, { seek: Math.floor(targetTime) });

        const seekTrackId = currentTrack.id;
        const onCanPlay = () => {
            const liveTrackId = useStore.getState().currentTrack?.id || null;
            if (
                seekRequestId !== seekRequestIdRef.current ||
                !shouldApplyAsyncPlaybackResult({ requestedTrackId: seekTrackId, currentTrackId: liveTrackId })
            ) {
                removeCanPlay();
                return;
            }

            const liveWantsPlayback = Boolean(useStore.getState().isPlaying);
            isSeekingRef.current = false;
            if (liveWantsPlayback) {
                audio.play().catch(err => {
                    if (err.name !== 'AbortError') console.error('[usePlayback] Seek play failed:', err);
                });
            }
            setIsLoading(false);
            removeCanPlay();
        };

        releaseAudioSourceBeforeSourceSwap(audio, 'remote seek');
        const removeCanPlay = registerSourceEventListener(audio, 'canplay', onCanPlay);
        audio.src = seekStreamUrl;
        audio.load();
    }, [audioRef, buildStreamUrl, clearStallTimeout, currentTrack, handlePlayFailure, isPlaying, publishPlaybackTime, recordPlayEnd, registerSourceEventListener, releaseAudioSourceBeforeSourceSwap, settings]);

    // === CLEANUP ===
    useEffect(() => {
        return () => {
            clearStallTimeout();
            if (fadeFrameRef.current) {
                cancelAnimationFrame(fadeFrameRef.current);
            }
            stopProgressTicker();
            releaseAudioSourceBeforeSourceSwap(audioRef.current, 'playback unmount');
        };
    }, [audioRef, clearStallTimeout, releaseAudioSourceBeforeSourceSwap, stopProgressTicker]);

    return {
        isLoading,
        currentTime,
        duration,
        handleTimeUpdate,
        handleEnded,
        handleSeek,
        playTrackImmediately,
        playLoadedAudioImmediately,
        handleCanPlay,
        handleSeeked,
        handleWaiting,
        handlePlayingEvent,
        handleLoadedMetadata,
        handleError
    };
};
