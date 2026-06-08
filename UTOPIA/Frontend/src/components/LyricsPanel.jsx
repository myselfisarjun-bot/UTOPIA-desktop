import React, { useState, useEffect, useRef, useMemo } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { getLyrics, LYRICS_CACHE_VERSION, normalizeLyricsResponse } from '../utils/api';
import { readStoredLyrics, writeStoredLyrics } from '../utils/lyricsCache';
import { FiMinus, FiMusic, FiPlus, FiRotateCcw } from 'react-icons/fi';
import {
    formatLyricSyncOffset,
    getActiveLyricIndex,
    getSeekTimeForLyric,
    LYRIC_SYNC_STEP_SECONDS,
    normalizeLyricSyncOffset,
    parseLRCToTimedArray,
} from '../utils/lyricsSync';

const lyricSyncStorageKey = (trackId) => trackId ? `utopia:lyrics-sync-offset:${trackId}` : null;

const LyricsPanel = () => {
    const { currentTrack, progress, setLyricsCache, seekTo, showToast } = useStore(useShallow(state => ({
        currentTrack: state.currentTrack,
        progress: state.progress,
        setLyricsCache: state.setLyricsCache,
        seekTo: state.seekTo,
        showToast: state.showToast,
    })));
    const [lyricsData, setLyricsData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [syncOffset, setSyncOffset] = useState(0);
    const scrollRef = useRef(null);
    const activeLineRef = useRef(null);
    const trackId = currentTrack?.id;
    const trackTitle = currentTrack?.title;
    const trackArtist = currentTrack?.artist;
    const trackChannelTitle = currentTrack?.channelTitle;
    const trackAlbum = currentTrack?.album;
    const trackDuration = currentTrack?.duration;
    const trackIsLocal = currentTrack?.isLocal;

    // Parse synced lyrics into timed array
    const timedLyrics = useMemo(() => {
        if (!lyricsData?.syncedLyrics) return null;
        return parseLRCToTimedArray(lyricsData.syncedLyrics);
    }, [lyricsData?.syncedLyrics]);

    const lyricsCacheKey = useMemo(() => {
        if (!trackId) return null;
        const duration = Number(trackDuration);
        return [
            LYRICS_CACHE_VERSION,
            trackId,
            trackTitle || '',
            trackArtist || trackChannelTitle || '',
            trackAlbum || '',
            Number.isFinite(duration) ? Math.round(duration) : 0,
            trackIsLocal ? 'local' : 'remote',
        ].join('::');
    }, [trackId, trackTitle, trackArtist, trackChannelTitle, trackAlbum, trackDuration, trackIsLocal]);

    const lyricsRequestTrack = useMemo(() => {
        if (!trackId) return null;

        return {
            id: trackId,
            title: trackTitle,
            artist: trackArtist,
            channelTitle: trackChannelTitle,
            album: trackAlbum,
            duration: trackDuration,
            isLocal: trackIsLocal,
        };
    }, [
        trackId,
        trackTitle,
        trackArtist,
        trackChannelTitle,
        trackAlbum,
        trackDuration,
        trackIsLocal,
    ]);

    // Find current active line index
    const activeLineIndex = useMemo(() => {
        return getActiveLyricIndex(timedLyrics, progress, syncOffset);
    }, [timedLyrics, progress, syncOffset]);


    // Auto-scroll to active line
    useEffect(() => {
        if (activeLineRef.current && scrollRef.current) {
            activeLineRef.current.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
            });
        }
    }, [activeLineIndex]);

    // Fetch Lyrics Logic (Same as before)
    const abortControllerRef = useRef(null);
    useEffect(() => {
        let timeoutId = null;
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const signal = controller.signal;

        const clearLyricsTimeout = () => {
            if (timeoutId) {
                window.clearTimeout(timeoutId);
                timeoutId = null;
            }
        };

        const fetchLyrics = async () => {
            if (!lyricsRequestTrack) {
                setLyricsData(null);
                setLoading(false);
                return;
            }

            // Check cache
            const cache = useStore.getState().lyricsCache;
            if (lyricsCacheKey && cache[lyricsCacheKey]) {
                const cachedLyrics = normalizeLyricsResponse(cache[lyricsCacheKey]);
                setLyricsData(cachedLyrics);
                setLoading(false);
                setError(null);
                return;
            }

            const storedLyrics = readStoredLyrics(lyricsCacheKey);
            if (storedLyrics) {
                const normalizedStoredLyrics = normalizeLyricsResponse(storedLyrics);
                setLyricsData(normalizedStoredLyrics);
                if (lyricsCacheKey) {
                    setLyricsCache(lyricsCacheKey, normalizedStoredLyrics);
                }
                setLoading(false);
                setError(null);
                return;
            }

            setLoading(true);
            setError(null);

            timeoutId = window.setTimeout(() => {
                if (!signal.aborted) {
                    controller.abort();
                    setError('Lyrics request timed out.');
                    setLoading(false);
                }
            }, 35000);

            try {
                const data = await getLyrics(lyricsRequestTrack, { signal });
                clearLyricsTimeout();

                if (signal.aborted) return;

                setLyricsData(data);
                if (lyricsCacheKey) {
                    setLyricsCache(lyricsCacheKey, data);
                    writeStoredLyrics(lyricsCacheKey, data);
                }
            } catch (err) {
                clearLyricsTimeout();
                if (err.name === 'AbortError' || err.name === 'CanceledError') return;
                if (!signal.aborted) {
                    setError(err.message || 'Failed to fetch lyrics.');
                }
            } finally {
                if (!signal.aborted) {
                    setLoading(false);
                }
            }
        };

        fetchLyrics();
        return () => {
            clearLyricsTimeout();
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
            }
            controller.abort();
        };
    }, [lyricsRequestTrack, lyricsCacheKey, setLyricsCache]);

    // Reset scroll when lyrics change
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = 0;
        }
    }, [lyricsData]);

    const hasSyncedLyrics = timedLyrics && timedLyrics.length > 0;
    const syncOffsetLabel = formatLyricSyncOffset(syncOffset);

    useEffect(() => {
        const storageKey = lyricSyncStorageKey(trackId);
        if (!storageKey) {
            setSyncOffset(0);
            return;
        }

        try {
            setSyncOffset(normalizeLyricSyncOffset(window.localStorage.getItem(storageKey)));
        } catch (storageError) {
            console.warn('[LyricsPanel] Unable to read lyric sync offset:', storageError.message);
            setSyncOffset(0);
        }
    }, [trackId]);

    const updateSyncOffset = (nextOffset) => {
        const normalizedOffset = normalizeLyricSyncOffset(nextOffset);
        setSyncOffset(normalizedOffset);

        const storageKey = lyricSyncStorageKey(trackId);
        if (!storageKey) return;

        try {
            if (normalizedOffset === 0) {
                window.localStorage.removeItem(storageKey);
            } else {
                window.localStorage.setItem(storageKey, String(normalizedOffset));
            }
        } catch (storageError) {
            console.warn('[LyricsPanel] Unable to save lyric sync offset:', storageError.message);
        }
    };

    const shiftSyncOffset = (delta) => {
        updateSyncOffset(syncOffset + delta);
    };

    const handleSearchWeb = async () => {
        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(`${currentTrack.title} ${currentTrack.artist || ''} lyrics`)}`;

        try {
            if (window.electronAPI?.openExternal) {
                const opened = await window.electronAPI.openExternal(searchUrl);
                if (opened) return;
            } else {
                const popup = window.open(searchUrl, '_blank', 'noopener,noreferrer');
                if (popup) return;
            }

            throw new Error('External search was blocked.');
        } catch (openError) {
            console.warn('[LyricsPanel] Unable to open web search:', openError.message);
            showToast('Could not open web search.', 'error');
        }
    };

    return (
        <div className="relative w-full h-full overflow-hidden bg-transparent">
            {/* Content Container */}
            <div
                ref={scrollRef}
                className="relative z-10 w-full h-full overflow-y-auto px-5 sm:px-8 md:px-16 py-20 hover-scrollbar scroll-smooth"
            >
                {loading ? (
                    <div className="flex flex-col items-center justify-center h-full gap-6 text-white min-h-[60vh]">
                        <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin"></div>
                        <p className="text-white/40 uppercase tracking-widest text-xs animate-pulse">Fetching Lyrics...</p>
                    </div>
                ) : !currentTrack ? (
                    <div className="flex flex-col items-center justify-center h-full text-center p-12 min-h-[60vh] gap-6">
                        <FiMusic size={48} className="text-white/20" />
                        <h2 className="text-2xl font-bold text-white/40">No Track Playing</h2>
                        <p className="text-white/20 text-sm">Play a song to synchronize lyrics</p>
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center h-full text-center p-12 min-h-[60vh]">
                        <h2 className="text-3xl font-bold text-white mb-3">
                            {error.includes('unavailable') ? 'Lyrics unavailable' : 'Lyrics not found'}
                        </h2>
                        <p className="text-white/40 mb-6 max-w-md">{error}</p>
                        <button
                            type="button"
                            onClick={handleSearchWeb}
                            className="px-8 py-3 bg-white text-black rounded-full font-bold hover:scale-105 transition-transform"
                        >
                            Search Web
                        </button>
                    </div>
                ) : (lyricsData?.instrumental || !lyricsData) ? (
                    <div className="flex flex-col items-center justify-center h-full text-center p-12 gap-6 min-h-[60vh]">
                        <FiMusic size={48} className="text-white/30 mb-4" />
                        <h2 className="text-3xl font-bold text-white/60">{lyricsData?.instrumental ? 'Instrumental' : 'No Lyrics Found'}</h2>
                        <p className="text-white/40">{lyricsData?.instrumental ? 'Enjoy the music' : 'This track doesn\'t have lyrics yet'}</p>
                    </div>
                ) : (
                    <div className="max-w-4xl mx-auto flex flex-col gap-8 pb-[50vh]">
                        {/* Optional Track Header inside Scroll View for context */}
                        <div className="mb-8 opacity-0 animate-fade-in" style={{ animationDelay: '0.2s', animationFillMode: 'forwards' }}>
                            {/* Can be empty or track info */}
                        </div>

                        {hasSyncedLyrics ? (
                            <div className="flex flex-col gap-6">
                                {timedLyrics.map((line, index) => {
                                    const isActive = index === activeLineIndex;
                                    const isPast = index < activeLineIndex;

                                    return (
                                        <button
                                            type="button"
                                            key={`${line.time}-${line.text}`}
                                            ref={isActive ? activeLineRef : null}
                                            className={`
                                                text-left font-bold transition-all duration-500 ease-out origin-left cursor-pointer
                                                ${isActive
                                                    ? 'text-3xl sm:text-4xl md:text-5xl text-white opacity-100 scale-100 tracking-tight leading-tight'
                                                    : isPast
                                                        ? 'text-xl sm:text-2xl md:text-3xl text-white/30 hover:text-white/60 opacity-50 scale-95 blur-[0.5px] leading-snug'
                                                        : 'text-xl sm:text-2xl md:text-3xl text-white/50 hover:text-white/80 opacity-70 scale-95 blur-[0.5px] leading-snug'
                                                }
                                            `}
                                            onClick={() => {
                                                if (seekTo && line.time >= 0) {
                                                    seekTo(getSeekTimeForLyric(line.time, syncOffset));
                                                }
                                            }}
                                            title={`Click to seek to ${Math.floor(getSeekTimeForLyric(line.time, syncOffset) / 60)}:${String(Math.floor(getSeekTimeForLyric(line.time, syncOffset) % 60)).padStart(2, '0')}`}
                                        >
                                            {line.text}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="text-center">
                                <pre className="whitespace-pre-wrap font-sans text-2xl leading-loose font-bold text-white/80">
                                    {lyricsData?.lyrics || 'No lyrics available.'}
                                </pre>
                            </div>
                        )}

                        {/* Footer Rights */}
                        <div className="mt-12 pt-12 border-t border-white/10 text-xs text-white/40 uppercase tracking-widest">
                            {lyricsData.source && <p>Lyrics provided by {lyricsData.source}</p>}
                            {hasSyncedLyrics && (
                                <div className="mt-6 flex items-center gap-2 normal-case tracking-normal">
                                    <button
                                        type="button"
                                        onClick={() => shiftSyncOffset(-LYRIC_SYNC_STEP_SECONDS)}
                                        className="h-10 w-10 rounded-full border border-white/10 bg-white/5 text-white/50 transition-colors hover:border-white/30 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/40"
                                        aria-label="Delay lyrics by 0.5 seconds"
                                        title="Delay lyrics by 0.5 seconds"
                                    >
                                        <FiMinus className="mx-auto" />
                                    </button>
                                    <span className="min-w-[56px] text-center text-sm font-bold text-white/70 tabular-nums" aria-live="polite">
                                        {syncOffsetLabel}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => shiftSyncOffset(LYRIC_SYNC_STEP_SECONDS)}
                                        className="h-10 w-10 rounded-full border border-white/10 bg-white/5 text-white/50 transition-colors hover:border-white/30 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/40"
                                        aria-label="Advance lyrics by 0.5 seconds"
                                        title="Advance lyrics by 0.5 seconds"
                                    >
                                        <FiPlus className="mx-auto" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => updateSyncOffset(0)}
                                        className="h-10 w-10 rounded-full border border-white/10 bg-white/5 text-white/50 transition-colors hover:border-white/30 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/40"
                                        aria-label="Reset lyric sync offset"
                                        title="Reset lyric sync offset"
                                    >
                                        <FiRotateCcw className="mx-auto" />
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default LyricsPanel;
