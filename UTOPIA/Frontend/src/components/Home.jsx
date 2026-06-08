import { FiClock, FiMusic, FiPlay, FiRefreshCw, FiHeart, FiLoader, FiAlertCircle } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { useMemo, useEffect, useState, useCallback, useRef } from 'react';
import { getYouTubePlaylist, searchPlaylists, searchVideos } from '../utils/api';
import NewReleasesSection from './sections/NewReleasesSection';
import ArtistsSection from './sections/ArtistsSection';
import FeaturedPlaylistsSection from './sections/FeaturedPlaylistsSection';
import PlaylistGridSection from './sections/PlaylistGridSection';
import { sanitizeMediaItems } from '../utils/sanitizer';

const getTimeBasedGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 18) return 'Good Afternoon';
    return 'Good Evening';
};

const Home = () => {
    const {
        recentlyPlayed,
        playlists,
        favorites,
        setCurrentTrack,
        setQueue,
        setIsPlaying,
        setCurrentView,
        toggleFavorite,
        isFavorite,
        setSearchResultPlaylists,
        setSearchResults,
        showToast
    } = useStore(useShallow(state => ({
        recentlyPlayed: state.recentlyPlayed,
        playlists: state.playlists,
        favorites: state.favorites,
        setCurrentTrack: state.setCurrentTrack,
        setQueue: state.setQueue,
        setIsPlaying: state.setIsPlaying,
        setCurrentView: state.setCurrentView,
        toggleFavorite: state.toggleFavorite,
        isFavorite: state.isFavorite,
        setSearchResultPlaylists: state.setSearchResultPlaylists,
        setSearchResults: state.setSearchResults,
        showToast: state.showToast,
    })));

    const greeting = useMemo(getTimeBasedGreeting, []);
    const [quickPlaylists, setQuickPlaylists] = useState(() => {
        try {
            const cached = localStorage.getItem('quick_playlists_cache');
            const parsed = cached ? sanitizeMediaItems(JSON.parse(cached)) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (err) {
            return [];
        }
    });
    const [quickLoading, setQuickLoading] = useState(false);
    const [refreshCooldown, setRefreshCooldown] = useState(false);
    const [openingPlaylistId, setOpeningPlaylistId] = useState(null);
    const lastRefreshRef = useRef(0);
    const hasLoadedRef = useRef(false);

    const playTrack = (track) => {
        setQueue([track]);
        setCurrentTrack(track);
        setIsPlaying(true);
    };

    const playPlaylist = (playlist) => {
        setCurrentView(`playlist/${playlist.id}`);
    };

    const quickPicks = useMemo(() => {
        const combined = [...recentlyPlayed.slice(0, 4), ...favorites.slice(0, 4)];
        const seen = new Set();
        const unique = [];
        combined.forEach(track => {
            if (track && !seen.has(track.id)) {
                seen.add(track.id);
                unique.push(track);
            }
        });
        return unique.slice(0, 6);
    }, [recentlyPlayed, favorites]);

    const loadPlaylists = useCallback(async (forceFresh = false) => {
        setQuickLoading(true);
        const cacheKey = 'quick_playlists_cache';
        const cacheTimestampKey = 'quick_playlists_cache_timestamp';
        const cacheExpiry = 5 * 60 * 1000;
        let cached = null;
        let timestamp = null;

        try {
            cached = localStorage.getItem(cacheKey);
            timestamp = localStorage.getItem(cacheTimestampKey);

            if (!forceFresh) {
                if (cached && timestamp) {
                    const age = Date.now() - parseInt(timestamp);
                    if (age < cacheExpiry) {
                        const parsed = JSON.parse(cached);
                        const cachedPlaylists = sanitizeMediaItems(parsed);
                        if (cachedPlaylists.length > 0) {
                            setQuickPlaylists(cachedPlaylists);
                            setQuickLoading(false);
                            return;
                        }
                    }
                }
            }

            const year = new Date().getFullYear();
            const queries = [`popular music ${year}`, `hits ${year}`, `trending ${year}`, `top charts ${year}`, 'chill', 'lofi hip hop', 'piano focus'];
            const query = queries[Math.floor(Math.random() * queries.length)];

            // Fetch MORE items (12) to allow for filtering of broken ones
            const playlists = await searchPlaylists(query, 12);

            // STRICT FILTERING: Ensure ID, Title, and Thumbnail exist
            const validPlaylists = (Array.isArray(playlists) ? playlists : [])
                .filter(p => p && p.id && p.title && p.thumbnail && !p.title.includes('Deleted video'))
                .slice(0, 5); // Keep top 5 valid ones

            if (validPlaylists.length === 0) {
                console.warn('No valid playlists found after filtering');
                // Fallback will handle empty state
            }

            setQuickPlaylists(validPlaylists);
            try {
                localStorage.setItem(cacheKey, JSON.stringify(validPlaylists));
                localStorage.setItem(cacheTimestampKey, Date.now().toString());
            } catch (err) {
                console.warn('Failed to cache quick playlists:', err);
            }
        } catch (err) {
            console.warn('Quick picks fetch failed:', err);
            try {
                if (cached) {
                    const parsed = JSON.parse(cached);
                    const cachedPlaylists = sanitizeMediaItems(parsed);
                    if (cachedPlaylists.length > 0) {
                        setQuickPlaylists(cachedPlaylists);
                    }
                }
            } catch (cacheErr) {
                console.warn('Failed to restore cached quick playlists:', cacheErr);
            }
            // If strictly failing, we might leave quickPlaylists empty to show fallback
        } finally {
            setQuickLoading(false);
        }
    }, []);

    useEffect(() => {
        if (hasLoadedRef.current) return;
        hasLoadedRef.current = true;
        loadPlaylists();
    }, [loadPlaylists]);

    const openPlaylist = async (playlist) => {
        if (!playlist || openingPlaylistId) return;

        setOpeningPlaylistId(playlist.id);
        try {
            let tracks = [];

            if (playlist.id) {
                try {
                    const playlistDetails = await getYouTubePlaylist(playlist.id);
                    tracks = Array.isArray(playlistDetails?.videos) ? playlistDetails.videos : [];
                } catch (playlistError) {
                    console.warn('[Home] Playlist track load failed, falling back to title search:', playlistError?.message || playlistError);
                }
            }

            if (tracks.length === 0) {
                tracks = await searchVideos(playlist.title, 25);
            }

            if (tracks && tracks.length > 0) {
                setSearchResults(tracks);
                setSearchResultPlaylists([playlist]);
                setQueue(tracks);
                setCurrentTrack(tracks[0]);
                setIsPlaying(true);
                setCurrentView('search');
            } else {
                showToast('Could not load tracks for this playlist', 'error');
            }
        } catch (err) {
            console.error('Failed to open playlist:', err);
            showToast('Failed to load playlist. Try another.', 'error');
        } finally {
            setOpeningPlaylistId(null);
        }
    };

    const handleRefreshQuickPicks = useCallback(() => {
        const now = Date.now();
        if (now - lastRefreshRef.current > 30000) {
            lastRefreshRef.current = now;
            loadPlaylists(true);
            return;
        }

        setRefreshCooldown(true);
        setTimeout(() => setRefreshCooldown(false), 2000);
    }, [loadPlaylists]);

    return (
        <div className="p-8 space-y-12 pb-40 w-full max-w-[1600px] mx-auto animate-enter">
            {/* Greeting */}
            <div className="flex items-center justify-between">
                <h1 className="text-4xl font-black text-white tracking-tight">{greeting}</h1>
            </div>

            {/* Quick Fresh */}
            {(quickPlaylists.length > 0 || quickPicks.length > 0) && (
                <section>
                    <div className="flex items-center justify-between mb-6">
                        <h2 className="text-xl font-bold text-white tracking-wide">Quick Fresh</h2>
                        <button
                            type="button"
                            aria-label="Refresh quick picks"
                            onClick={handleRefreshQuickPicks}
                            className="p-3 rounded-xl hover:bg-white/15 text-white transition-colors border border-transparent hover:border-white/10"
                            disabled={quickLoading || refreshCooldown}
                            title="Refresh"
                        >
                            <FiRefreshCw className={quickLoading ? 'animate-spin text-white' : 'text-white'} size={18} />
                        </button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                        {quickPlaylists.length > 0
                            ? quickPlaylists.map((playlist, index) => (
                                <div
                                    key={`${playlist.id}-${index}`}
                                    className="group relative hover-spring animate-enter"
                                    style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'both' }}
                                >
                                    <button
                                        type="button"
                                        aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                                        className="block w-full text-left cursor-pointer"
                                        onClick={() => playPlaylist(playlist)}
                                    >
                                        <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/10 shadow-lg group-hover:scale-[1.03] transition-transform duration-500">
                                            {playlist.thumbnail ? (
                                                <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-gray-400 bg-black/20">
                                                    <FiMusic className="text-5xl opacity-40" />
                                                </div>
                                            )}
                                        </div>
                                        <div className="px-1">
                                            <h3 className="font-bold line-clamp-2 text-white text-base mb-1 group-hover:text-white group-hover:underline underline-offset-4 transition-all" title={playlist.title}>
                                                {playlist.title}
                                            </h3>
                                            <p className="text-xs font-medium text-gray-400 truncate uppercase tracking-wider">
                                                {playlist.artist || 'Channel'}
                                            </p>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Play playlist ${playlist.title || 'playlist'}`}
                                        className={`absolute inset-x-0 top-0 aspect-square rounded-2xl bg-black/40 flex items-center justify-center backdrop-blur-[2px] transition-opacity duration-300 ${openingPlaylistId === playlist.id ? 'opacity-100' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'}`}
                                        onClick={() => openPlaylist(playlist)}
                                    >
                                        {openingPlaylistId === playlist.id ? (
                                            <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center backdrop-blur-md animate-scale-in">
                                                <FiLoader className="text-white text-xl animate-spin" />
                                            </div>
                                        ) : (
                                            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center shadow-[0_0_20px_rgba(255,255,255,0.6)] transform scale-50 group-hover:scale-100 transition-all duration-300">
                                                <FiPlay className="text-black text-xl ml-1 fill-black" />
                                            </div>
                                        )}
                                    </button>
                                </div>
                            ))
                            : quickPicks.map((track, index) => (
                                <div
                                    key={`${track.id}-${index}`}
                                    className="group relative hover-spring animate-enter"
                                    style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'both' }}
                                >
                                    <button
                                        type="button"
                                        aria-label={`Play ${track.title || 'track'}`}
                                        className="block w-full text-left cursor-pointer"
                                        onClick={() => playTrack(track)}
                                    >
                                        <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/10 shadow-lg group-hover:scale-[1.03] transition-transform duration-500">
                                            <img
                                                src={track.thumbnail}
                                                alt={track.title}
                                                className="w-full h-full object-cover"
                                            />
                                            <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
                                                <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-lg transform scale-50 group-hover:scale-100 transition-all duration-300">
                                                    <FiPlay className="fill-current text-xl ml-1" />
                                                </div>
                                            </div>
                                        </div>
                                        <div className="px-1">
                                            <h3 className="font-bold truncate text-white text-base mb-1 group-hover:underline underline-offset-4 transition-all">
                                                {track.title}
                                            </h3>
                                            <p className="text-xs font-medium text-gray-400 truncate uppercase tracking-wider">
                                                {track.artist}
                                            </p>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={isFavorite(track.id) ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                                        onClick={() => toggleFavorite(track)}
                                        className="absolute top-3 right-3 p-2 rounded-full bg-black/50 text-white backdrop-blur-md opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-all hover:scale-110"
                                    >
                                        {isFavorite(track.id) ? <FaHeart className="text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.8)]" /> : <FiHeart />}
                                    </button>
                                </div>
                            ))}
                    </div>
                </section>
            )}

            {/* New Releases & Trending */}
            <NewReleasesSection />

            {/* Artists Section */}
            <ArtistsSection />

            {/* Featured Playlists */}
            <FeaturedPlaylistsSection />

            {/* Chill Vibes */}
            <PlaylistGridSection title="Chill Vibes" query="chill vibes music playlist" />

            {/* Late Night */}
            <PlaylistGridSection title="Late Night" query="late night vibes music playlist" />

            {/* Recently Played */}
            {recentlyPlayed.length > 0 && (
                <section>
                    <h2 className="text-xl font-bold text-white tracking-wide mb-6">Recently Played</h2>
                    <div className="flex gap-6 overflow-x-auto pb-6 hover-scrollbar snap-x">
                        {recentlyPlayed.slice(0, 10).map((track, index) => (
                            <button
                                type="button"
                                key={`recent-${track.id}-${index}`}
                                aria-label={`Play ${track.title || 'track'}`}
                                className="min-w-[150px] w-[150px] cursor-pointer group snap-start hover-spring animate-enter text-left"
                                style={{ animationDelay: `${index * 50 + 200}ms`, animationFillMode: 'both' }}
                                onClick={() => playTrack(track)}
                            >
                                <div className="aspect-square mb-3 rounded-xl overflow-hidden relative shadow-lg glass-panel border-white/5">
                                    <img
                                        src={track.thumbnailHigh || track.thumbnail}
                                        alt={track.title}
                                        className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700"
                                    />
                                    <div className="absolute inset-0 bg-black/20 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center">
                                        <FiPlay className="text-white text-3xl drop-shadow-md" />
                                    </div>
                                </div>
                                <h3 className="font-bold truncate text-white text-sm mb-1 group-hover:text-white transition-colors">
                                    {track.title}
                                </h3>
                                <p className="text-xs font-medium text-gray-400 truncate">
                                    {track.artist}
                                </p>
                            </button>
                        ))}
                    </div>
                </section>
            )}

            {/* Your Playlists */}
            <section>
                <h2 className="text-xl font-bold text-white tracking-wide mb-6">Your Playlists</h2>
                {(playlists || []).length > 0 ? (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                        {(playlists || []).map((playlist, index) => (
                            <button
                                type="button"
                                key={playlist.id}
                                aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                                onClick={() => playPlaylist(playlist)}
                                className="group cursor-pointer relative hover-spring animate-enter text-left"
                                style={{ animationDelay: `${index * 50 + 400}ms`, animationFillMode: 'both' }}
                            >
                                <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/10 bg-white/5 shadow-lg group-hover:shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-all duration-300 group-hover:-translate-y-1">
                                    {playlist.thumbnail ? (
                                        <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                                    ) : (
                                        <div className="w-full h-full flex items-center justify-center">
                                            <FiMusic className="text-5xl text-white/10 group-hover:text-white/40 transition-colors" />
                                        </div>
                                    )}
                                    {/* Play Overlay */}
                                    <div className="absolute bottom-4 right-4 translate-y-4 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-300">
                                        <div className="w-10 h-10 rounded-full bg-white shadow-[0_0_15px_rgba(255,255,255,0.6)] flex items-center justify-center text-black">
                                            <FiPlay className="fill-current ml-1" />
                                        </div>
                                    </div>
                                </div>
                                <div className="px-1">
                                    <h3 className="font-bold truncate text-white text-base mb-1 group-hover:text-white transition-colors">
                                    {playlist.title}
                                </h3>
                                <p className="text-xs font-medium text-gray-400 truncate">
                                        {playlist.songs?.length || playlist.songIds?.length || 0} tracks
                                </p>
                            </div>
                        </button>
                        ))}
                    </div>
                ) : (
                    <div className="border border-dashed border-white/10 rounded-2xl p-12 flex flex-col items-center justify-center text-gray-400">
                        <FiMusic className="text-5xl mb-4 opacity-50" />
                        <h3 className="font-bold text-lg text-white">No playlists yet</h3>
                        <p className="text-sm opacity-70">Start adding to your library!</p>
                    </div>
                )}
            </section>
        </div>
    );
};

export default Home;
