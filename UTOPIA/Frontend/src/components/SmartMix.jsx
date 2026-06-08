import React, { useCallback, useEffect, useRef, useState } from "react";
import useStore from "../store/useStore";
import { useShallow } from 'zustand/react/shallow';
import { searchVideos } from "../utils/api";
import { FiPlay, FiRefreshCw, FiClock, FiActivity, FiTrendingUp, FiSun, FiMoon, FiPlus, FiHeart, FiThumbsDown } from "react-icons/fi";
import { FaHeart, FaThumbsDown } from "react-icons/fa";
import PlaylistSelector from "./PlaylistSelector";

const shuffleTracks = (tracks) => {
    const shuffled = Array.from(tracks);

    for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }

    return shuffled;
};

const SmartMix = () => {
    const {
        recentlyPlayed = [],
        favorites = [],
        setQueue,
        playTrack: playStoreTrack,
        toggleFavorite,
        dislikeTrack,
        undislikeTrack,
        dislikedTracks = [],
        settings,
    } = useStore(useShallow(state => ({
        recentlyPlayed: state.recentlyPlayed,
        favorites: state.favorites,
        setQueue: state.setQueue,
        playTrack: state.playTrack,
        toggleFavorite: state.toggleFavorite,
        dislikeTrack: state.dislikeTrack,
        undislikeTrack: state.undislikeTrack,
        dislikedTracks: state.dislikedTracks,
        settings: state.settings,
    })));
    const [recommendations, setRecommendations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [reason, setReason] = useState("");
    const [selectedTrackForPlaylist, setSelectedTrackForPlaylist] = useState(null);
    const [contextIcon, setContextIcon] = useState(null);
    const generationRequestRef = useRef(0);
    const favoriteTrackIds = React.useMemo(() => new Set(favorites.map(track => track.id)), [favorites]);
    const dislikedTrackIds = React.useMemo(() => new Set(dislikedTracks), [dislikedTracks]);

    const generateRecommendations = useCallback(async (forceRefresh = false, isCancelled = () => false) => {
        const requestId = generationRequestRef.current + 1;
        generationRequestRef.current = requestId;
        const isLatestGeneration = () => generationRequestRef.current === requestId && !isCancelled();
        const ensureLatestGeneration = () => {
            if (!isLatestGeneration()) {
                const staleError = new Error("Stale Smart Mix generation");
                staleError.name = "StaleGenerationError";
                throw staleError;
            }
        };

        setLoading(true);
        let Icon = FiActivity;

        // 1. Contextual Data (Time of Day)
        const hour = new Date().getHours();
        let timeLabel = "";

        if (hour >= 5 && hour < 12) {
            timeLabel = "Morning Boost";
            Icon = FiSun;
        } else if (hour >= 12 && hour < 18) {
            timeLabel = "Afternoon Focus";
            Icon = FiClock;
        } else if (hour >= 18 && hour < 22) {
            timeLabel = "Evening Relax";
            Icon = FiMoon;
        } else {
            timeLabel = "Late Night Vibes";
            Icon = FiMoon;
        }

        try {
            // Import engine dynamically to ensure it's initialized
            const { getSmartMixRecommendations, songProfiles, explorationPool, invalidateSmartMixCache } = await import("../recommendation/engine");
            ensureLatestGeneration();

            // Force refresh if requested
            if (forceRefresh) {
                invalidateSmartMixCache();
            }

            // Get recommended data (now returns { ids, seedArtists, seedCount })
            const result = getSmartMixRecommendations(20, forceRefresh);
            const { ids: recommendedIds, seedArtists, seedCount } = result;

            if (recommendedIds && recommendedIds.length > 0) {
                // Map IDs to full track objects
                const tracks = recommendedIds.flatMap(id => {
                    const profile = songProfiles.get(id) || explorationPool.get(id)?.profile;
                    if (!profile) return [];

                    // Convert profile to track format expected by UI
                    return [{
                        id: profile.songId,
                        title: profile.title,
                        artist: profile.artist,
                        thumbnail: profile.thumbnail || (profile.thumbnails && profile.thumbnails[0]?.url) || '',
                        thumbnailHigh: profile.thumbnailHigh || profile.thumbnail || (profile.thumbnails && profile.thumbnails[profile.thumbnails.length - 1]?.url) || '',
                        duration: profile.duration,
                        channelTitle: profile.artist, // fallback
                        sourceType: profile.sourceType,
                        thumbnails: profile.thumbnails || (profile.thumbnail ? [{ url: profile.thumbnail }] : [])
                    }];
                });

                ensureLatestGeneration();
                setRecommendations(tracks);

                // Generate dynamic reason text
                let reasonText = "";
                if (seedArtists && seedArtists.length > 0) {
                    if (seedArtists.length === 1) {
                        reasonText = `Based on ${seedArtists[0]}`;
                    } else if (seedArtists.length === 2) {
                        reasonText = `Based on ${seedArtists[0]} & ${seedArtists[1]}`;
                    } else {
                        const otherCount = seedArtists.length - 2;
                        reasonText = `Based on ${seedArtists[0]}, ${seedArtists[1]} +${otherCount} more`;
                    }
                } else if (seedCount > 0) {
                    reasonText = `Curated from ${seedCount} recent tracks`;
                } else {
                    reasonText = "Curated for you";
                }

                setReason(`${reasonText} • ${timeLabel}`);
                setContextIcon(() => Icon);
            } else {
                // FALLBACK: If engine returns nothing (cold start), use limited artist search
                const recentArtists = recentlyPlayed.slice(0, 10).flatMap(t => t.artist ? [t.artist] : []);
                const uniqueRecent = [...new Set(recentArtists)].slice(0, 3); // Max 3 unique artists

                if (uniqueRecent.length > 0) {
                    // Register recent tracks to engine for future use
                    const { registerTracks } = await import("../recommendation/engine");
                    ensureLatestGeneration();
                    registerTracks(recentlyPlayed.slice(0, 20), false);

                    // Search for ONE combined query (reduces API calls)
                    const query = uniqueRecent.join(" ") + " music";
                    const results = await searchVideos(query, 15, { noCancelPrevious: true });
                    ensureLatestGeneration();
                    const shuffled = shuffleTracks(results);
                    setRecommendations(shuffled);
                    setReason(`Exploring ${uniqueRecent[0]} • ${timeLabel}`);
                } else {
                    // Complete cold start - single generic search
                    const results = await searchVideos("popular music hits", 15, { noCancelPrevious: true });
                    ensureLatestGeneration();
                    setRecommendations(shuffleTracks(results));
                    setReason(`Exploring new music • ${timeLabel}`);
                }
                setContextIcon(() => Icon);
            }

        } catch (err) {
            if (err?.name === "StaleGenerationError") return;
            if (!isLatestGeneration()) return;
            console.error("Failed to generate recommendations:", err);
            // Fallback to error state (empty list)
            setRecommendations([]);
        } finally {
            if (isLatestGeneration()) {
                setLoading(false);
            }
        }
    }, [recentlyPlayed]);

    useEffect(() => {
        let isCancelled = false;
        generateRecommendations(false, () => isCancelled);
        return () => {
            isCancelled = true;
        };
    }, [generateRecommendations]);


    const handlePlay = (track, index) => {
        setQueue(recommendations, index);
        playStoreTrack(track);
    };

    const handleTrackRowKeyDown = (event, track, index) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;

        event.preventDefault();
        handlePlay(track, index);
    };

    return (
        <div className="flex-1 flex flex-col h-full overflow-hidden animate-fade-in">
            {/* Header / Context */}
            <div className="p-5 sm:p-8 border-b border-white/10 bg-gradient-to-r from-white/5 to-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                <div className="flex items-center gap-4 sm:gap-6 min-w-0">
                    <div className="relative w-16 h-16 sm:w-24 sm:h-24 rounded-2xl overflow-hidden shadow-[0_0_40px_rgba(0,0,0,0.3)] border border-white/10 group/header flex-shrink-0">
                        {recommendations[0] ? (
                            <>
                                <img
                                    src={recommendations[0].thumbnailHigh || recommendations[0].thumbnail}
                                    className="w-full h-full object-cover transition-transform duration-700 group-hover/header:rotate-3 group-hover/header:scale-110"
                                    alt=""
                                />
                                <div className="absolute inset-0 bg-black/40 flex items-center justify-center backdrop-blur-[2px]">
                                    {contextIcon ? React.createElement(contextIcon, { className: "text-4xl text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.5)]" }) : <FiActivity className="text-4xl text-white" />}
                                </div>
                            </>
                        ) : (
                            <div className="w-full h-full bg-gradient-to-br from-white/10 to-white/5 flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.1)]">
                                {contextIcon ? React.createElement(contextIcon, { className: "text-4xl text-white" }) : <FiActivity className="text-4xl text-white" />}
                            </div>
                        )}
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-3xl sm:text-4xl font-black text-white leading-tight tracking-tighter mb-1">Smart Mix</h2>
                        <p className="text-xs sm:text-sm font-bold text-white tracking-wide uppercase flex items-center gap-2 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] animate-pulse"></span>
                            <span className="truncate">{reason}</span>
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    aria-label="Refresh smart mix"
                    onClick={() => generateRecommendations(true)}
                    className="group p-4 rounded-full bg-white/5 hover:bg-white text-white hover:text-black transition-all border border-white/10 hover:border-white shadow-lg hover:shadow-[0_0_25px_rgba(255,255,255,0.6)] active:scale-95"
                    title="Refresh Mix"
                >
                    <FiRefreshCw className={`text-xl ${loading ? "animate-spin" : "group-hover:rotate-180 transition-transform duration-500"}`} />
                </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto pb-24">
                {loading ? (
                    <div className="flex flex-col items-center justify-center h-64 gap-6">
                        <div className="relative">
                            <div className="w-16 h-16 border-4 border-white/5 border-t-white rounded-full animate-spin"></div>
                            <div className="absolute inset-0 flex items-center justify-center">
                                <div className="w-2 h-2 bg-white rounded-full shadow-[0_0_10px_rgba(255,255,255,0.8)]"></div>
                            </div>
                        </div>
                        <p className="text-white/40 font-bold uppercase tracking-widest animate-pulse">Tuning Frequency...</p>
                    </div>
                ) : recommendations.length > 0 ? (
                    <div className="p-0 overflow-x-auto hover-scrollbar">
                        <table className="w-full min-w-[640px] text-left border-collapse">
                            <thead className="sticky top-0 z-10 glass-panel border-b border-white/5">
                                <tr>
                                    <th className="py-4 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider w-16 text-center">#</th>
                                    <th className="py-4 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider">Title</th>
                                    <th className="py-4 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider">Artist</th>
                                    <th className="py-4 px-6 font-bold text-xs text-gray-400 uppercase tracking-wider w-40 text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {recommendations.map((track, index) => {
                                    const thumb = track.thumbnail || (track.thumbnails && track.thumbnails[0]?.url);
                                    const isTrackFavorite = favoriteTrackIds.has(track.id);
                                    const isTrackDisliked = dislikedTrackIds.has(track.id);
                                    return (
                                        <tr
                                            key={track.id + "-" + index}
                                            role="button"
                                            tabIndex={0}
                                            aria-label={`Play ${track.title || "track"}`}
                                            onClick={() => handlePlay(track, index)}
                                            onKeyDown={(event) => handleTrackRowKeyDown(event, track, index)}
                                            className="group border-b border-white/10 hover:bg-white/10 transition-colors cursor-pointer"
                                        >
                                            <td className="py-4 px-6 text-center">
                                                <span className="text-gray-400/60 font-black text-xs group-hover:text-white transition-colors">{index + 1}</span>
                                            </td>

                                            <td className="py-3 px-6">
                                                <div className="flex items-center gap-4">
                                                    {thumb ? (
                                                        <img src={thumb} alt="" className="w-10 h-10 rounded-lg object-cover shadow-sm" />
                                                    ) : (
                                                        <div className="w-10 h-10 rounded-lg bg-white/10 flex items-center justify-center">
                                                            <FiPlay className="text-white/40" />
                                                        </div>
                                                    )}
                                                    <span className="font-bold text-white text-sm">{track.title}</span>
                                                </div>
                                            </td>

                                            <td className="py-3 px-6 text-sm text-gray-400">
                                                {track.artist || track.channelTitle || "Unknown"}
                                            </td>

                                            <td className="py-3 px-6 text-center">
                                                <div className="flex items-center justify-center gap-3 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
                                                    <button
                                                        type="button"
                                                        aria-label={isTrackDisliked ? `Remove dislike for ${track.title}` : `Dislike ${track.title}`}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            isTrackDisliked ? undislikeTrack(track.id) : dislikeTrack(track.id);
                                                        }}
                                                        className={`w-11 h-11 flex items-center justify-center rounded-full hover:bg-white/10 hover:scale-110 transition-transform ${isTrackDisliked ? 'text-white' : 'text-gray-400 hover:text-white'}`}
                                                        title="Dislike"
                                                    >
                                                        {isTrackDisliked ? <FaThumbsDown /> : <FiThumbsDown />}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        aria-label={isTrackFavorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            toggleFavorite(track);
                                                        }}
                                                        className={`w-11 h-11 flex items-center justify-center rounded-full hover:bg-white/10 hover:scale-110 transition-transform ${isTrackFavorite ? 'text-red-500' : 'text-gray-400 hover:text-red-500'}`}
                                                        title="Favorite"
                                                    >
                                                        {isTrackFavorite ? <FaHeart /> : <FiHeart />}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        aria-label={`Add ${track.title} to playlist`}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setSelectedTrackForPlaylist(track);
                                                        }}
                                                        className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 hover:scale-110 transition-transform"
                                                        title="Add to Playlist"
                                                    >
                                                        <FiPlus />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
                        <div className="w-20 h-20 rounded-full bg-white/10 border border-white/20 flex items-center justify-center mb-6">
                            <FiRefreshCw className="text-4xl text-white/40" />
                        </div>
                        <h3 className="text-xl font-bold text-white mb-2">No Signal Found</h3>
                        <p className="text-gray-400 max-w-md">
                            We couldn't connect to the frequency. Try refreshing.
                        </p>
                    </div>
                )}
            </div>
            {selectedTrackForPlaylist && (
                <PlaylistSelector
                    track={selectedTrackForPlaylist}
                    onClose={() => setSelectedTrackForPlaylist(null)}
                />
            )}
        </div >
    );
};

export default SmartMix;
