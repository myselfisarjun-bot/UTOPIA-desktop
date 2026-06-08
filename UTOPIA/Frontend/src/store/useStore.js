import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { v4 as uuidv4 } from 'uuid';
import { getYouTubePlaylist, isExpectedConnectivityError, searchPlaylists, searchVideos } from '../utils/api.js';
import { normalizeTrackMediaItem, normalizeTrackMediaItems } from '../utils/mediaItem.js';

/**
 * Creates a hybrid storage adapter that:
 * - Uses Electron's app data folder when running in Electron (data survives browser clear)
 * - Falls back to localStorage when running in web browser
 */
const createHybridStorage = () => {
    // Check if Electron storage API is available
    const hasElectronStorage = typeof window !== 'undefined' &&
        window.electronAPI?.storage?.get &&
        window.electronAPI?.storage?.set;

    if (hasElectronStorage) {
        return {
            getItem: async (name) => {
                try {
                    return await window.electronAPI.storage.get(name);
                } catch (e) {
                    console.warn('[Store] Electron storage read failed, using localStorage');
                    return localStorage.getItem(name);
                }
            },
            setItem: async (name, value) => {
                try {
                    await window.electronAPI.storage.set(name, value);
                } catch (e) {
                    console.warn('[Store] Electron storage write failed, using localStorage');
                    localStorage.setItem(name, value);
                }
            },
            removeItem: async (name) => {
                try {
                    await window.electronAPI.storage.remove(name);
                } catch (e) {
                    localStorage.removeItem(name);
                }
            },
        };
    }

    // Fallback to localStorage for web
    return localStorage;
};

const emitRecommendationSignal = (label, callback) => {
    Promise.resolve()
        .then(async () => {
            const engine = await import('../recommendation/engine.js');
            await callback(engine);
        })
        .catch((e) => {
            console.warn(`[Store] Recommendation signal failed (${label}):`, e);
        });
};

let activeSearchRequestId = 0;

const isOfflineSearchRejection = (result) => (
    result.status === 'rejected' &&
    isExpectedConnectivityError(result.reason)
);

const extractYouTubePlaylistId = (value) => {
    const text = String(value || '').trim();
    if (!text) return null;

    try {
        const url = new URL(text);
        const hostname = url.hostname.replace(/^www\./, '').toLowerCase();
        const isYouTubeHost = hostname === 'youtube.com' || hostname === 'music.youtube.com' || hostname === 'youtu.be';
        if (isYouTubeHost) {
            return url.searchParams.get('list');
        }
    } catch (error) {
        // Fall back to regex parsing for pasted URL fragments.
    }

    const match = text.match(/[?&]list=([^#&?]+)/);
    if (!match?.[1]) return null;

    try {
        return decodeURIComponent(match[1]);
    } catch (error) {
        return match[1];
    }
};

const toImportedPlaylistTrack = (video) => normalizeTrackMediaItem({
    id: video.id,
    title: video.title || 'Unknown',
    artist: video.artist || video.channelTitle || 'Unknown',
    duration: video.duration || 0,
    thumbnail: video.thumbnail || '',
    thumbnailHigh: video.thumbnailHigh || video.thumbnail || '',
});

const normalizePlaylistMediaItems = (playlists = []) => (
    Array.isArray(playlists)
        ? playlists.map((playlist) => ({
            ...playlist,
            songs: normalizeTrackMediaItems(playlist?.songs || []),
            songIds: Array.isArray(playlist?.songIds) ? playlist.songIds : [],
        }))
        : []
);

const normalizePersistedPlaybackState = (state = {}) => ({
    ...state,
    favorites: normalizeTrackMediaItems(state.favorites || []),
    dislikedTracks: normalizeTrackMediaItems(state.dislikedTracks || []),
    recentlyPlayed: normalizeTrackMediaItems(state.recentlyPlayed || []),
    localTracks: normalizeTrackMediaItems(state.localTracks || []),
    playlists: normalizePlaylistMediaItems(state.playlists || []),
});

const normalizePlaylistTitle = (title) => (
    String(title || 'New Playlist')
        .replace(/\s+/g, ' ')
        .trim() || 'New Playlist'
);

const getUniquePlaylistTitle = (title, playlists, excludePlaylistId = null) => {
    const baseTitle = normalizePlaylistTitle(title);
    const existingTitles = new Set(
        (playlists || [])
            .filter((playlist) => playlist?.id !== excludePlaylistId)
            .map((playlist) => normalizePlaylistTitle(playlist?.title).toLowerCase())
    );

    if (!existingTitles.has(baseTitle.toLowerCase())) {
        return baseTitle;
    }

    let suffix = 2;
    let candidate = `${baseTitle} ${suffix}`;
    while (existingTitles.has(candidate.toLowerCase())) {
        suffix += 1;
        candidate = `${baseTitle} ${suffix}`;
    }
    return candidate;
};

const defaultUserProfile = {
    displayName: 'Utopia Listener',
    handle: 'utopia-listener',
    email: '',
    bio: 'Building a private music universe on this device.',
    location: 'Local device',
    joinedAt: Date.now(),
    lastEditedAt: null,
    privacy: {
        publicProfile: false,
        showListeningActivity: false,
        showTopStats: true,
        showPublicPlaylists: true,
        allowProfileDiscovery: false,
    },
};

const findTrackOccurrenceIndex = (tracks, track, fallbackIndex = -1) => {
    if (!Array.isArray(tracks) || !track) return -1;

    if (
        Number.isInteger(fallbackIndex) &&
        fallbackIndex >= 0 &&
        fallbackIndex < tracks.length &&
        tracks[fallbackIndex]?.id === track.id
    ) {
        return fallbackIndex;
    }

    const identityIndex = tracks.findIndex((queuedTrack) => queuedTrack === track);
    if (identityIndex !== -1) return identityIndex;

    return tracks.findIndex((queuedTrack) => queuedTrack?.id === track.id);
};

const nextPlaybackVersion = (state) => (
    Number.isFinite(state?.playbackVersion) ? state.playbackVersion + 1 : 1
);

const moveItem = (items, fromIndex, toIndex) => {
    const nextItems = [...items];
    const [item] = nextItems.splice(fromIndex, 1);
    nextItems.splice(toIndex, 0, item);
    return nextItems;
};

const getMovedOccurrenceIndex = (activeIndex, fromIndex, toIndex) => {
    if (activeIndex < 0) return -1;
    if (fromIndex === activeIndex) return toIndex;

    if (fromIndex < activeIndex && toIndex >= activeIndex) {
        return activeIndex - 1;
    }

    if (fromIndex > activeIndex && toIndex <= activeIndex) {
        return activeIndex + 1;
    }

    return activeIndex;
};

const getTrackOccurrenceRank = (items, track, index) => {
    if (!Array.isArray(items) || !track || index < 0) return 0;

    const compareByIdentity = items.some((item) => item === track);
    const matchesTrack = (item) => compareByIdentity
        ? item === track
        : item?.id === track.id;

    let rank = 0;
    for (let itemIndex = 0; itemIndex < Math.min(index, items.length); itemIndex += 1) {
        if (matchesTrack(items[itemIndex])) {
            rank += 1;
        }
    }

    return rank;
};

const findTrackOccurrenceIndexByRank = (items, track, occurrenceRank = 0) => {
    if (!Array.isArray(items) || !track) return -1;

    const compareByIdentity = items.some((item) => item === track);
    const matchesTrack = (item) => compareByIdentity
        ? item === track
        : item?.id === track.id;

    let seenMatches = 0;
    for (let index = 0; index < items.length; index += 1) {
        if (!matchesTrack(items[index])) continue;

        if (seenMatches === occurrenceRank) {
            return index;
        }

        seenMatches += 1;
    }

    return -1;
};

const removeTrackOccurrence = (items, trackToRemove, occurrenceRank = 0) => {
    if (!Array.isArray(items) || !trackToRemove) return Array.isArray(items) ? [...items] : [];

    const compareByIdentity = items.some((track) => track === trackToRemove);
    const matchesTrack = (track) => compareByIdentity
        ? track === trackToRemove
        : track?.id === trackToRemove.id;

    let removeIndex = -1;
    let seenMatches = 0;
    for (let index = 0; index < items.length; index += 1) {
        if (!matchesTrack(items[index])) continue;

        if (seenMatches === occurrenceRank) {
            removeIndex = index;
            break;
        }

        seenMatches += 1;
    }

    if (removeIndex === -1) return [...items];

    const nextItems = [...items];
    nextItems.splice(removeIndex, 1);
    return nextItems;
};

const useStore = create(
    persist(
        (set, get) => ({
            // --- Playback State ---
            currentTrack: null,
            isPlaying: false,
            isMuted: false,
            volume: 100, // 0-100
            isShuffling: false,
            repeatMode: 'off', // 'off' | 'all' | 'one'
            progress: 0, // Current playback progress in seconds
            playbackVersion: 0, // Increments when a new queue occurrence should load
            seekHandler: null, // Callback to seek audio (set by PlayerBar)
            playbackController: null, // Imperative audio controller (set by PlayerBar)

            // --- Queue State ---
            queue: [], // The actual list of tracks to play
            originalQueue: [], // Backup for un-shuffling
            currentIndex: -1,

            // --- UI State ---
            showQueue: false,
            showLyrics: false,
            isFullScreen: false, // New state for Immersive Mode
            currentView: 'home', // 'home', 'search', 'library', etc.
            searchQuery: '',
            isSearching: false,
            isCreatePlaylistModalOpen: false,
            navigationStack: ['home'],
            navigationIndex: 0,
            toast: { visible: false, message: '', type: 'info' },

            // --- Library State ---
            favorites: [],
            favoritePlaylists: [], // Favorite playlists
            dislikedTracks: [], // Tracks user has disliked
            recentlyPlayed: [],
            localTracks: [],
            playlists: [], // User-created playlists
            searchResults: [],
            searchResultPlaylists: [],
            searchError: '',
            searchHistory: [], // Past search queries for suggestions (max 50)
            recommendations: [],
            autoplayQueue: [], // Spotify-style: recommendations that play when explicit queue ends
            lyricsCache: {}, // Cache for fetched lyrics { trackId: lyricsData }
            userProfile: defaultUserProfile,

            // --- Settings State ---
            settings: {
                compactMode: false,
                showTrackNumbers: true,
                audioQuality: 'high',
                gaplessPlayback: true,
                normalizeVolume: false,
                recommendationEngineEnabled: true,
                autoPlayRecommendations: true,
            },

            // --- Actions ---

            // Playback Controls
            setIsPlaying: (isPlaying) => set({ isPlaying }),
            setPlaybackController: (controller) => set({ playbackController: controller }),

            setVolume: (volume) => set({ volume }),

            setMuted: (isMuted) => set({ isMuted }),

            toggleShuffle: () => {
                const { isShuffling, queue, currentTrack, currentIndex } = get();
                const newShuffling = !isShuffling;

                if (newShuffling) {
                    // Turn Shuffle ON
                    // Shuffle everything EXCEPT the active queue occurrence.
                    const activeIndex = findTrackOccurrenceIndex(queue, currentTrack, currentIndex);
                    const tracksToShuffle = queue.filter((_, index) => index !== activeIndex);
                    for (let i = tracksToShuffle.length - 1; i > 0; i--) {
                        const j = Math.floor(Math.random() * (i + 1));
                        [tracksToShuffle[i], tracksToShuffle[j]] = [tracksToShuffle[j], tracksToShuffle[i]];
                    }
                    const activeTrack = activeIndex >= 0 ? queue[activeIndex] : currentTrack;
                    const newQueue = activeTrack ? [activeTrack, ...tracksToShuffle] : tracksToShuffle;

                    set({
                        isShuffling: true,
                        originalQueue: queue, // Save original order
                        queue: newQueue,
                        currentIndex: activeTrack ? 0 : -1
                    });
                } else {
                    // Turn Shuffle OFF - Restore original order
                    const { originalQueue } = get();
                    // Find where current track is in original queue
                    const newIndex = currentTrack
                        ? findTrackOccurrenceIndex(originalQueue, currentTrack)
                        : -1;

                    set({
                        isShuffling: false,
                        queue: originalQueue,
                        currentIndex: newIndex
                    });
                }
            },

            toggleRepeat: () => {
                const modes = ['off', 'all', 'one'];
                const current = get().repeatMode;
                const next = modes[(modes.indexOf(current) + 1) % modes.length];
                set({ repeatMode: next });
            },

            // Queue Management
            setCurrentTrack: (track) => {
                // Find if track is in queue, if not add it(?). 
                // Simple setter for now, typically handled by playTrack
                const mediaTrack = normalizeTrackMediaItem(track);
                const { queue, currentIndex } = get();
                const index = mediaTrack ? findTrackOccurrenceIndex(queue, mediaTrack, currentIndex) : -1;
                set((state) => ({
                    currentTrack: mediaTrack,
                    progress: 0,
                    ...(mediaTrack ? { playbackVersion: nextPlaybackVersion(state) } : {}),
                    ...(index !== -1 ? { currentIndex: index } : {})
                }));
                // Update History
                if (mediaTrack) {
                    emitRecommendationSignal('register-current-track', ({ registerTrack }) => {
                        registerTrack(mediaTrack);
                    });

                    const { recentlyPlayed } = get();
                    const newHistory = [mediaTrack, ...recentlyPlayed.filter(t => t.id !== mediaTrack.id)].slice(0, 50);
                    set({ recentlyPlayed: newHistory });

                    const controller = get().playbackController;
                    if (controller?.playTrack) {
                        controller.playTrack(mediaTrack);
                    }
                }
            },

            setCurrentIndex: (index) => set({ currentIndex: index }),

            setProgress: (progress) => set({ progress: Number.isFinite(progress) ? Math.max(0, progress) : 0 }),

            // Global seek functionality (used by LyricsPanel click-to-seek)
            setSeekHandler: (handler) => set({ seekHandler: handler }),
            seekTo: (time) => {
                const handler = get().seekHandler;
                if (handler) handler(time);
            },

            // Update duration for a track across all relevant state slices
            updateTrackDuration: (trackId, duration) => {
                if (!trackId || !duration || duration <= 0) return;
                const roundedDuration = Math.round(duration);

                set((state) => {
                    const updateTrack = (track) => {
                        if (!track) return track;
                        if (track.id === trackId && (!track.duration || track.duration === 0)) {
                            return { ...track, duration: roundedDuration };
                        }
                        return track;
                    };

                    const updateTrackList = (list) => list.map(updateTrack);

                    return {
                        currentTrack: updateTrack(state.currentTrack),
                        queue: updateTrackList(state.queue),
                        originalQueue: updateTrackList(state.originalQueue),
                        favorites: updateTrackList(state.favorites),
                        recentlyPlayed: updateTrackList(state.recentlyPlayed),
                    };
                });
            },

            playTrack: (track) => {
                const mediaTrack = normalizeTrackMediaItem(track);
                if (!mediaTrack) return;

                // Plays a track and sets it as current. 
                // If track is from a list, the UI should have already updated the queue via setQueue
                // This function assumes the queue is already set or we just play this one song.
                emitRecommendationSignal('register-played-track', ({ registerTrack }) => {
                    registerTrack(mediaTrack);
                });

                const { queue, currentIndex } = get();
                const index = findTrackOccurrenceIndex(queue, mediaTrack, currentIndex);

                if (index !== -1) {
                    set((state) => ({
                        currentTrack: mediaTrack,
                        currentIndex: index,
                        isPlaying: true,
                        progress: 0,
                        playbackVersion: nextPlaybackVersion(state),
                    }));
                } else {
                    // If not in queue, clear queue and play only this (or add to queue?)
                    // Simplest 'Play' behavior:
                    set((state) => ({
                        queue: [mediaTrack],
                        currentIndex: 0,
                        currentTrack: mediaTrack,
                        isPlaying: true,
                        progress: 0,
                        originalQueue: [mediaTrack],
                        playbackVersion: nextPlaybackVersion(state),
                    }));
                }

                // Add to history
                const { recentlyPlayed } = get();
                const newHistory = [mediaTrack, ...recentlyPlayed.filter(t => t.id !== mediaTrack.id)].slice(0, 50);
                set({ recentlyPlayed: newHistory });

                const controller = get().playbackController;
                if (controller?.playTrack) {
                    controller.playTrack(mediaTrack);
                }
            },

            playNext: (force = false) => {
                const { queue, currentIndex, repeatMode, autoplayQueue, settings, currentTrack, progress } = get();
                const activeQueueIndex = findTrackOccurrenceIndex(queue, currentTrack, currentIndex);
                const effectiveCurrentIndex = activeQueueIndex >= 0 ? activeQueueIndex : currentIndex;

                if (force && currentTrack?.id) {
                    emitRecommendationSignal('manual-next-skip', ({ recordPlayEnd }) => {
                        recordPlayEnd(currentTrack.id, progress || 0);
                    });
                }

                // Handle Repeat One (only if not forced by user click)
                if (repeatMode === 'one' && !force) {
                    set({ isPlaying: true });
                    return;
                }

                // Try explicit queue first
                if (queue.length > 0) {
                    let nextIndex = effectiveCurrentIndex + 1;

                    if (nextIndex < queue.length) {
                        set((state) => ({
                            currentIndex: nextIndex,
                            currentTrack: queue[nextIndex],
                            isPlaying: true,
                            progress: 0,
                            playbackVersion: nextPlaybackVersion(state),
                        }));
                        return;
                    }

                    // End of explicit queue
                    if (repeatMode === 'all') {
                        set((state) => ({
                            currentIndex: 0,
                            currentTrack: queue[0],
                            isPlaying: true,
                            progress: 0,
                            playbackVersion: nextPlaybackVersion(state),
                        }));
                        return;
                    }
                }

                // Explicit queue exhausted - try autoplay queue (Spotify/YT Music style)
                if (settings?.autoPlayRecommendations && autoplayQueue.length > 0) {
                    const [nextTrack, ...remainingAutoplay] = autoplayQueue;
                    set((state) => ({
                        currentTrack: nextTrack,
                        autoplayQueue: remainingAutoplay,
                        isPlaying: true,
                        progress: 0,
                        playbackVersion: nextPlaybackVersion(state),
                    }));

                    // Refill autoplay if running low
                    if (remainingAutoplay.length < 3) {
                        get().refillAutoplayQueue();
                    }
                    return;
                }

                // Nothing to play - stop
                set({ isPlaying: false });
            },

            playPrevious: () => {
                const { queue, currentIndex, currentTrack, progress, seekHandler, isPlaying } = get();
                if (queue.length === 0 && !currentTrack) return;

                const activeQueueIndex = findTrackOccurrenceIndex(queue, currentTrack, currentIndex);
                const effectiveCurrentIndex = activeQueueIndex >= 0 ? activeQueueIndex : currentIndex;
                const shouldRestartCurrent = progress > 3 || effectiveCurrentIndex <= 0;
                if (shouldRestartCurrent) {
                    if (seekHandler) {
                        seekHandler(0);
                    }
                    set({ progress: 0, isPlaying: Boolean(currentTrack) && isPlaying });
                    return;
                }

                let prevIndex = effectiveCurrentIndex - 1;
                if (prevIndex < 0) prevIndex = 0; // Or wrap around?

                set((state) => ({
                    currentIndex: prevIndex,
                    currentTrack: queue[prevIndex],
                    isPlaying: true,
                    progress: 0,
                    playbackVersion: nextPlaybackVersion(state),
                }));
            },

            setQueue: (tracks, startIndex = 0) => {
                const safeTracks = normalizeTrackMediaItems(Array.isArray(tracks) ? tracks : []);
                const numericIndex = Number.isFinite(startIndex) ? startIndex : 0;
                const boundedIndex = safeTracks.length > 0
                    ? Math.max(0, Math.min(safeTracks.length - 1, numericIndex))
                    : -1;
                set({
                    queue: safeTracks,
                    originalQueue: safeTracks,
                    currentIndex: boundedIndex
                });
            },

            addToQueue: (track) => {
                const mediaTrack = normalizeTrackMediaItem(track);
                if (!mediaTrack) return;

                const { queue, originalQueue, currentTrack, currentIndex } = get();
                const updatedQueue = [...queue, mediaTrack];
                const updatedOriginal = [...originalQueue, mediaTrack];
                const activeQueueIndex = findTrackOccurrenceIndex(updatedQueue, currentTrack, currentIndex);
                set({
                    queue: updatedQueue,
                    originalQueue: updatedOriginal,
                    ...(activeQueueIndex >= 0 ? { currentIndex: activeQueueIndex } : {})
                });
                emitRecommendationSignal('queue-add', ({ registerTrack, recordQueueAdd }) => {
                    registerTrack(mediaTrack);
                    recordQueueAdd(mediaTrack.id);
                });
                get().showToast(`Added to queue: ${mediaTrack.title}`, 'success');
            },

            playTrackNext: (track) => {
                const mediaTrack = normalizeTrackMediaItem(track);
                if (!mediaTrack) return;

                const { queue, currentIndex, originalQueue, currentTrack } = get();
                const newQueue = [...queue];
                const activeQueueIndex = findTrackOccurrenceIndex(queue, currentTrack, currentIndex);
                const effectiveCurrentIndex = activeQueueIndex >= 0 ? activeQueueIndex : currentIndex;

                const insertIndex = Math.max(0, Math.min(newQueue.length, effectiveCurrentIndex + 1));
                newQueue.splice(insertIndex, 0, mediaTrack);

                const newOriginalQueue = (originalQueue.length > 0 ? originalQueue : queue).slice();
                const currentOccurrenceRank = getTrackOccurrenceRank(queue, currentTrack, effectiveCurrentIndex);
                const originalCurrentIndex = findTrackOccurrenceIndexByRank(
                    newOriginalQueue,
                    currentTrack,
                    currentOccurrenceRank
                );
                const originalInsertIndex = originalCurrentIndex >= 0
                    ? originalCurrentIndex + 1
                    : Math.max(0, Math.min(newOriginalQueue.length, insertIndex));
                newOriginalQueue.splice(originalInsertIndex, 0, mediaTrack);

                set({
                    queue: newQueue,
                    originalQueue: newOriginalQueue
                });
                emitRecommendationSignal('play-next-add', ({ registerTrack, recordQueueAdd }) => {
                    registerTrack(mediaTrack);
                    recordQueueAdd(mediaTrack.id);
                });
                get().showToast(`Will play next: ${mediaTrack.title}`, 'success');
            },

            removeFromQueue: (index) => {
                const { queue, currentIndex, originalQueue } = get();
                if (!Number.isInteger(index) || index < 0 || index >= queue.length) return;

                const newQueue = [...queue];
                const [removedTrack] = newQueue.splice(index, 1);
                const removedOccurrenceRank = getTrackOccurrenceRank(queue, removedTrack, index);
                const newOriginalQueue = removeTrackOccurrence(originalQueue, removedTrack, removedOccurrenceRank);

                // Adjust current index if needed
                let newIndex = currentIndex;
                let nextTrackPatch = {};

                if (index < currentIndex) {
                    newIndex--;
                } else if (index === currentIndex) {
                    const nextIndex = newQueue.length > 0 ? Math.min(index, newQueue.length - 1) : -1;
                    const nextTrack = nextIndex >= 0 ? newQueue[nextIndex] : null;

                    newIndex = nextIndex;
                    nextTrackPatch = {
                        currentTrack: nextTrack,
                        isPlaying: Boolean(nextTrack),
                        progress: 0,
                        ...(nextTrack ? { playbackVersion: nextPlaybackVersion(get()) } : {}),
                    };
                }

                set({
                    queue: newQueue,
                    originalQueue: newOriginalQueue,
                    currentIndex: newIndex,
                    ...nextTrackPatch,
                });
            },

            moveQueueItem: (fromIndex, toIndex) => {
                const { queue, currentIndex, currentTrack } = get();
                if (
                    !Number.isInteger(fromIndex) ||
                    !Number.isInteger(toIndex) ||
                    fromIndex < 0 ||
                    fromIndex >= queue.length ||
                    toIndex < 0 ||
                    toIndex >= queue.length ||
                    fromIndex === toIndex
                ) {
                    return;
                }

                const nextQueue = moveItem(queue, fromIndex, toIndex);
                const activeTrack = currentTrack || queue[currentIndex] || null;
                const activeQueueIndex = findTrackOccurrenceIndex(queue, activeTrack, currentIndex);
                const nextCurrentIndex = getMovedOccurrenceIndex(activeQueueIndex, fromIndex, toIndex);

                set({
                    queue: nextQueue,
                    originalQueue: nextQueue,
                    currentIndex: nextCurrentIndex,
                    ...(activeTrack ? { currentTrack: nextQueue[nextCurrentIndex] || activeTrack } : {}),
                });
            },

            setShowQueue: (show) => set({ showQueue: show }),

            // Autoplay Queue Management (Spotify/YT Music style)
            refillAutoplayQueue: async () => {
                const { currentTrack, autoplayQueue, recentlyPlayed, queue } = get();
                if (!currentTrack) return;

                try {
                    // Dynamic import to avoid circular dependency
                    const { getSmartMixRecommendations, injectGlobalCandidates, primeFromBestTracks, songProfiles, explorationPool } = await import('../recommendation/engine.js');

                    // NEW: Prime exploration pool with relevant content from best tracks
                    // This breaks the context bubble without introducing random/irrelevant videos
                    if (autoplayQueue.length < 2) {
                        primeFromBestTracks().catch(e => console.warn('[Store] Priming failed:', e));
                    }

                    // Attempt 1: Get recommendations
                    let result = getSmartMixRecommendations(10, true);

                    // If failed (empty), try injecting global candidates and retrying
                    if (!result?.ids || result.ids.length === 0) {
                        await injectGlobalCandidates(true); // Force refresh
                        result = getSmartMixRecommendations(10, true);
                    }

                    if (!result?.ids || result.ids.length === 0) return;

                    // Filter out duplicates (already in queue, autoplay, or recently played)
                    const existingIds = new Set([
                        currentTrack.id,
                        ...autoplayQueue.map(t => t.id),
                        ...queue.map(t => t.id),
                        ...recentlyPlayed.slice(0, 20).map(t => t.id)
                    ]);

                    const newTrackIds = result.ids.filter(id => !existingIds.has(id)).slice(0, 5);

                    // Map IDs to full track objects
                    const newTracks = normalizeTrackMediaItems(newTrackIds.map(id => {
                        const profile = songProfiles.get(id) || explorationPool.get(id)?.profile;
                        if (!profile) return null;
                        return {
                            id: profile.songId,
                            title: profile.title,
                            artist: profile.artist,
                            thumbnail: profile.thumbnail,
                            thumbnailHigh: profile.thumbnailHigh,
                            duration: profile.duration,
                            channelTitle: profile.artist,
                            sourceType: profile.sourceType
                        };
                    }).filter(Boolean));

                    if (newTracks.length > 0) {
                        set({ autoplayQueue: [...autoplayQueue, ...newTracks] });
                    }
                } catch (e) {
                    console.warn('[Store] Could not refill autoplay queue:', e.message);
                }
            },

            clearAutoplayQueue: () => set({ autoplayQueue: [] }),

            // Library management
            toggleFavorite: (track) => {
                const mediaTrack = normalizeTrackMediaItem(track);
                if (!mediaTrack) return;

                const { favorites } = get();
                const exists = favorites.find(t => t.id === mediaTrack.id);

                if (exists) {
                    set({ favorites: favorites.filter(t => t.id !== mediaTrack.id) });
                    emitRecommendationSignal('favorite-remove', ({ clearExplicitLike }) => {
                        clearExplicitLike(mediaTrack.id);
                    });
                    get().showToast('Removed from favorites', 'info');
                } else {
                    set({ favorites: [mediaTrack, ...favorites] });
                    emitRecommendationSignal('favorite-add', ({ registerTrack, recordExplicitLike }) => {
                        registerTrack(mediaTrack);
                        recordExplicitLike(mediaTrack.id);
                    });
                    get().showToast('Added to favorites', 'success');
                }
            },

            isFavorite: (id) => {
                return get().favorites.some(t => t.id === id);
            },

            // Favorite Playlists
            toggleFavoritePlaylist: (playlist) => {
                const { favoritePlaylists } = get();
                const exists = favoritePlaylists.find(p => p.id === playlist.id);

                if (exists) {
                    set({ favoritePlaylists: favoritePlaylists.filter(p => p.id !== playlist.id) });
                    get().showToast('Removed playlist from favorites', 'info');
                } else {
                    set({ favoritePlaylists: [playlist, ...favoritePlaylists] });
                    get().showToast('Added playlist to favorites', 'success');
                }
            },

            // Check if a playlist is in favorites
            isFavoritePlaylist: (playlistId) => {
                return get().favoritePlaylists.some(p => p.id === playlistId);
            },

            addTrackToPlaylist: (track, playlistId) => {
                const mediaTrack = normalizeTrackMediaItem(track);
                if (!mediaTrack) return;

                const { playlists } = get();
                let didAddTrack = false;
                const updatedPlaylists = playlists.map(p => {
                    if (p.id === playlistId) {
                        // New format: store full track data in 'songs' array
                        const songs = p.songs || [];
                        // Also check legacy songIds for backward compat
                        const existingSongIds = p.songIds || [];

                        // Only add if not already present in either array
                        if (!songs.some(s => s.id === mediaTrack.id) && !existingSongIds.includes(mediaTrack.id)) {
                            const trackData = normalizeTrackMediaItem({
                                id: mediaTrack.id,
                                title: mediaTrack.title || 'Unknown',
                                artist: mediaTrack.artist || 'Unknown',
                                duration: mediaTrack.duration || 0,
                                thumbnail: mediaTrack.thumbnail || '',
                                thumbnailHigh: mediaTrack.thumbnailHigh || mediaTrack.thumbnail || '',
                                isLocal: mediaTrack.isLocal,
                                url: mediaTrack.url,
                                localSessionId: mediaTrack.localSessionId,
                                fileName: mediaTrack.fileName,
                                source: mediaTrack.source,
                                playback: mediaTrack.playback,
                            });
                            didAddTrack = true;
                            return {
                                ...p,
                                songs: [...songs, trackData],
                                songIds: [...existingSongIds, mediaTrack.id],
                            };
                        }
                    }
                    return p;
                });
                set({ playlists: updatedPlaylists });
                if (didAddTrack) {
                    emitRecommendationSignal('playlist-add', ({ registerTrack, recordPlaylistAdd }) => {
                        registerTrack(mediaTrack);
                        recordPlaylistAdd(mediaTrack.id, playlistId);
                    });
                }
                get().showToast(`Added ${mediaTrack.title} to playlist`, 'success');
            },

            removeTrackFromPlaylist: (trackId, playlistId) => {
                const { playlists } = get();
                const updatedPlaylists = playlists.map(p => {
                    if (p.id === playlistId) {
                        return {
                            ...p,
                            // Remove from new songs array
                            songs: (p.songs || []).filter(s => s.id !== trackId),
                            // Also remove from legacy songIds for backward compat
                            songIds: (p.songIds || []).filter(id => id !== trackId)
                        };
                    }
                    return p;
                });
                set({ playlists: updatedPlaylists });
                get().showToast('Removed track from playlist', 'info');
            },

            renamePlaylist: (playlistId, newTitle) => {
                const { playlists } = get();
                const safeTitle = getUniquePlaylistTitle(newTitle, playlists, playlistId);
                let renamedPlaylist = null;
                const updatedPlaylists = playlists.map(p => {
                    if (p.id === playlistId) {
                        renamedPlaylist = { ...p, title: safeTitle };
                        return renamedPlaylist;
                    }
                    return p;
                });
                set({ playlists: updatedPlaylists });
                get().showToast('Playlist renamed', 'success');
                return renamedPlaylist;
            },

            createPlaylist: (title) => {
                const { playlists } = get();
                const safeTitle = getUniquePlaylistTitle(title, playlists);
                const newPlaylist = {
                    id: `local-${uuidv4()}`,
                    title: safeTitle,
                    description: 'User Created Playlist',
                    source: 'local',
                    thumbnail: '',
                    songs: [],
                    songIds: [],
                    createdAt: Date.now()
                };
                set({ playlists: [newPlaylist, ...playlists] });
                get().showToast(`Playlist "${newPlaylist.title}" created`, 'success');
                return newPlaylist;
            },

            deletePlaylist: (playlistId) => {
                const { playlists } = get();
                set({ playlists: playlists.filter(p => p.id !== playlistId) });
                get().showToast('Playlist deleted', 'info');
            },

            // Disliked Tracks
            dislikeTrack: (trackId) => {
                const { dislikedTracks } = get();
                if (!dislikedTracks.includes(trackId)) {
                    set({ dislikedTracks: [...dislikedTracks, trackId] });
                    emitRecommendationSignal('dislike-track', ({ recordNotInterested }) => {
                        recordNotInterested(trackId, { reason: 'dislike' });
                    });
                    get().showToast('Track disliked', 'info');
                }
            },

            undislikeTrack: (trackId) => {
                const { dislikedTracks } = get();
                set({ dislikedTracks: dislikedTracks.filter(id => id !== trackId) });
                emitRecommendationSignal('undislike-track', ({ clearNegativeFeedback }) => {
                    clearNegativeFeedback(trackId);
                });
            },

            isDisliked: (trackId) => {
                return get().dislikedTracks.includes(trackId);
            },

            // UI
            // UI
            setCurrentView: (view, fromNavigation = false) => {
                if (!view) return;

                const { navigationStack, navigationIndex, showLyrics, setShowLyrics } = get();

                // Always close lyrics on any view change
                if (showLyrics) setShowLyrics(false);

                if (fromNavigation) {
                    set({ currentView: view });
                    return;
                }

                // Truncate forward history and push new view
                const currentStack = [...navigationStack].slice(0, navigationIndex + 1);

                // Don't push if it's the same as the latest entry in our truncated stack
                if (currentStack[currentStack.length - 1] !== view) {
                    currentStack.push(view);
                    // Limit stack size to 50 items
                    if (currentStack.length > 50) {
                        currentStack.shift();
                    }
                }

                set({
                    currentView: view,
                    navigationStack: currentStack,
                    navigationIndex: currentStack.length - 1
                });
            },

            goBack: () => {
                const { navigationIndex, navigationStack, showLyrics, setShowLyrics } = get();

                // Special case: if lyrics are open, back button should just close them first
                if (showLyrics) {
                    setShowLyrics(false);
                    return;
                }

                if (navigationIndex > 0) {
                    const newIndex = navigationIndex - 1;
                    const prevView = navigationStack[newIndex];
                    set({
                        currentView: prevView,
                        navigationIndex: newIndex
                    });
                }
            },

            goForward: () => {
                const { navigationIndex, navigationStack, showLyrics, setShowLyrics } = get();

                // Close lyrics if they were open (moving "forward" to a page shouldn't keep lyrics context if it changed)
                if (showLyrics) setShowLyrics(false);

                if (navigationIndex < navigationStack.length - 1) {
                    const newIndex = navigationIndex + 1;
                    const nextView = navigationStack[newIndex];
                    set({
                        currentView: nextView,
                        navigationIndex: newIndex
                    });
                }
            },

            setShowLyrics: (show) => set({ showLyrics: show }),

            showToast: (message, type = 'info') => {
                // Cancel any existing toast timer to prevent race conditions
                if (window._utopiaToastTimer) {
                    clearTimeout(window._utopiaToastTimer);
                }
                set({ toast: { visible: true, message, type } });
                window._utopiaToastTimer = setTimeout(() => {
                    set({ toast: { visible: false, message: '', type: 'info' } });
                    window._utopiaToastTimer = null;
                }, 3000);
            },

            toggleQueue: () => set((state) => ({ showQueue: !state.showQueue })),
            toggleLyrics: () => set((state) => ({ showLyrics: !state.showLyrics })),
            toggleFullScreen: () => set((state) => ({ isFullScreen: !state.isFullScreen })),
            setCreatePlaylistModalOpen: (open) => set({ isCreatePlaylistModalOpen: open }),

            setLyricsCache: (trackId, data) => set((state) => ({
                lyricsCache: { ...state.lyricsCache, [trackId]: data }
            })),

            // Data setters
            setLocalTracks: (tracks) => set({ localTracks: normalizeTrackMediaItems(tracks || []) }),
            setSearchResults: (results) => set({ searchResults: normalizeTrackMediaItems(results || []) }),
            setSearchResultPlaylists: (playlists) => set({ searchResultPlaylists: playlists }),
            setSearchError: (error) => set({ searchError: error || '' }),
            setRecommendations: (recs) => set({ recommendations: normalizeTrackMediaItems(recs || []) }),
            setPlaylists: (playlists) => set({ playlists: normalizePlaylistMediaItems(playlists || []) }),

            // --- Recommendation Signals ---
            recordPlayStart: async (songId, duration) => {
                try {
                    const { recordPlayStart, registerTrack } = await import('../recommendation/engine.js');
                    const track = get().currentTrack;
                    if (track?.id === songId) {
                        registerTrack({ ...track, duration: duration || track.duration });
                    }
                    recordPlayStart(songId, duration);
                } catch (e) {
                    console.warn('[Store] Failed to record play start:', e);
                }
            },

            recordPlayEnd: async (songId, listenedSeconds) => {
                try {
                    const { recordPlayEnd } = await import('../recommendation/engine.js');
                    recordPlayEnd(songId, listenedSeconds);
                } catch (e) {
                    console.warn('[Store] Failed to record play end:', e);
                }
            },

            // --- Business Logic ---
            performSearch: async (query) => {
                if (!query || query.trim().length === 0) return;

                const trimmedQuery = query.trim();
                const requestId = activeSearchRequestId + 1;
                activeSearchRequestId = requestId;
                const isLatestSearchRequest = () => requestId === activeSearchRequestId;

                set({
                    searchQuery: trimmedQuery,
                    currentView: 'search',
                    isSearching: true,
                    searchError: ''
                });

                get().addSearchQuery(trimmedQuery);

                try {
                    const playlistId = extractYouTubePlaylistId(trimmedQuery);

                    if (playlistId) {
                        try {
                            const playlistData = await getYouTubePlaylist(playlistId);
                            if (!isLatestSearchRequest()) return;

                            const videos = Array.isArray(playlistData?.videos) ? playlistData.videos : [];
                            if (videos.length === 0) {
                                throw new Error('Playlist is empty or contains no playable tracks.');
                            }

                            get().addLocalTracks(videos);

                            import('../recommendation/engine.js')
                                .then(({ initRecommendationEngine }) => {
                                    initRecommendationEngine(videos);
                                })
                                .catch((error) => {
                                    console.warn('[Store] Failed to initialize recommendations for imported playlist:', error?.message || error);
                                });

                            const trackData = videos.map(toImportedPlaylistTrack);
                            const newPlaylist = get().createPlaylist(playlistData.title || 'Imported Playlist');
                            const importedPlaylist = {
                                ...newPlaylist,
                                description: 'Imported from YouTube',
                                source: 'youtube',
                                songIds: trackData.map((track) => track.id),
                                songs: trackData,
                                thumbnail: trackData[0]?.thumbnail || '',
                            };

                            set((state) => ({
                                playlists: state.playlists.map((playlist) => (
                                    playlist.id === newPlaylist.id ? importedPlaylist : playlist
                                )),
                                searchResults: trackData,
                                searchResultPlaylists: [importedPlaylist],
                                currentView: `playlist/${newPlaylist.id}`,
                                isSearching: false,
                                searchError: '',
                            }));
                            get().showToast('Playlist imported successfully', 'success');
                            return;
                        } catch (error) {
                            if (!isLatestSearchRequest()) return;

                            console.error('Playlist import failed:', error);
                            set({
                                searchResults: [],
                                searchResultPlaylists: [],
                                isSearching: false,
                                searchError: error.message || 'Playlist import failed.',
                            });
                            get().showToast(`Playlist import failed: ${error.message || 'Try another playlist.'}`, 'error');
                            return;
                        }
                    }

                    const lowerQuery = trimmedQuery.toLowerCase();
                    const localPlaylistMatches = get().playlists.filter((playlist) => (
                        (playlist.title || '').toLowerCase().includes(lowerQuery)
                    ));

                    const [videoResults, playlistResults] = await Promise.allSettled([
                        searchVideos(trimmedQuery, 40),
                        searchPlaylists(trimmedQuery, 10)
                    ]);

                    if (!isLatestSearchRequest()) return;

                    const videos = videoResults.status === 'fulfilled' ? videoResults.value || [] : [];
                    const remotePlaylists = playlistResults.status === 'fulfilled' ? playlistResults.value || [] : [];
                    const videoSearchOffline = isOfflineSearchRejection(videoResults);
                    const playlistSearchOffline = isOfflineSearchRejection(playlistResults);
                    const localPlaylistIds = new Set(localPlaylistMatches.map((playlist) => String(playlist.id)));
                    const playlists = [
                        ...localPlaylistMatches,
                        ...remotePlaylists.filter((playlist) => !localPlaylistIds.has(String(playlist.id)))
                    ];

                    if (videoResults.status === 'rejected' && !videoSearchOffline) {
                        console.warn('Video search failed:', videoResults.reason);
                    }

                    if (playlistResults.status === 'rejected' && !playlistSearchOffline) {
                        console.warn('Playlist search failed:', playlistResults.reason);
                    }

                    const bothRemoteSearchesFailed = videoResults.status === 'rejected' && playlistResults.status === 'rejected';
                    const searchFailureMessage = bothRemoteSearchesFailed
                        ? (
                            videoSearchOffline || playlistSearchOffline
                                ? videoResults.reason?.message || playlistResults.reason?.message || 'Cannot connect to the music service. Check the backend server or network connection and try again.'
                                : 'Search failed. Showing local playlist matches if available.'
                        )
                        : '';

                    set({
                        searchResults: normalizeTrackMediaItems(videos || []),
                        searchResultPlaylists: playlists || [],
                        isSearching: false,
                        searchError: searchFailureMessage
                    });

                    if (bothRemoteSearchesFailed) {
                        get().showToast(searchFailureMessage, 'error');
                    }
                } catch (error) {
                    if (!isLatestSearchRequest()) return;

                    if (error.message === 'CANCELLED') {
                        set({ isSearching: false });
                        return;
                    }

                    console.error('Search failed:', error);
                    set({
                        searchResults: [],
                        searchResultPlaylists: [],
                        isSearching: false,
                        searchError: error.message || 'Search failed.'
                    });
                    get().showToast('Search failed: ' + error.message, 'error');
                }
            },

            addLocalTracks: (newTracks) => {
                const { localTracks } = get();
                const existingIds = new Set(localTracks.map(t => t.id));
                const normalizedTracks = normalizeTrackMediaItems(newTracks || []);
                const uniqueNewTracks = normalizedTracks.filter(t => !existingIds.has(t.id));
                if (uniqueNewTracks.length > 0) {
                    set({ localTracks: [...localTracks, ...uniqueNewTracks] });
                }
            },
            removeLocalTrack: (trackId) => set((state) => ({
                localTracks: state.localTracks.filter(track => track.id !== trackId)
            })),

            // Search history for suggestions
            addSearchQuery: (query) => {
                if (!query || query.trim().length < 2) return;
                const { searchHistory } = get();
                const trimmed = query.trim();
                // Remove if exists (to move to front), then add to front, cap at 50
                const filtered = searchHistory.filter(q => q.toLowerCase() !== trimmed.toLowerCase());
                set({ searchHistory: [trimmed, ...filtered].slice(0, 50) });
            },

            clearSearchHistory: () => set({ searchHistory: [] }),

            updateSettings: (newSettings) => {
                set((state) => ({
                    settings: { ...state.settings, ...newSettings }
                }));

                if (Object.prototype.hasOwnProperty.call(newSettings, 'recommendationEngineEnabled')) {
                    emitRecommendationSignal('settings-recommendation-toggle', ({ setEngineConfig }) => {
                        setEngineConfig({ enabled: newSettings.recommendationEngineEnabled });
                    });
                }
            },

            updateUserProfile: (profilePatch) => {
                set((state) => ({
                    userProfile: {
                        ...defaultUserProfile,
                        ...state.userProfile,
                        ...profilePatch,
                        privacy: {
                            ...defaultUserProfile.privacy,
                            ...(state.userProfile?.privacy || {}),
                            ...(profilePatch?.privacy || {}),
                        },
                        lastEditedAt: Date.now(),
                    }
                }));
            },

            updateProfilePrivacy: (privacyPatch) => {
                set((state) => ({
                    userProfile: {
                        ...defaultUserProfile,
                        ...state.userProfile,
                        privacy: {
                            ...defaultUserProfile.privacy,
                            ...(state.userProfile?.privacy || {}),
                            ...privacyPatch,
                        },
                        lastEditedAt: Date.now(),
                    }
                }));
            },
        }),
        {
            name: 'utopia-storage', // unique name
            storage: createJSONStorage(createHybridStorage),
            version: 2,
            migrate: (persistedState) => normalizePersistedPlaybackState(persistedState || {}),
            partialize: (state) => ({
                // Only persist these fields
                volume: state.volume,
                isMuted: state.isMuted,
                isShuffling: state.isShuffling,
                repeatMode: state.repeatMode,
                favorites: normalizeTrackMediaItems(state.favorites || []),
                favoritePlaylists: state.favoritePlaylists,
                dislikedTracks: normalizeTrackMediaItems(state.dislikedTracks || []),
                recentlyPlayed: normalizeTrackMediaItems(state.recentlyPlayed || []),
                localTracks: normalizeTrackMediaItems(state.localTracks || []),
                playlists: normalizePlaylistMediaItems(state.playlists || []),
                searchHistory: state.searchHistory,
                settings: state.settings,
                userProfile: state.userProfile,
            }),
        }
    )
);

export default useStore;
