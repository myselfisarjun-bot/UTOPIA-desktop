import { useMemo, useState } from 'react';
import { FiPlay, FiHeart, FiMoreHorizontal, FiClock, FiMusic } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import SongMenu from './SongMenu';

const EqualizerIcon = () => (
    <div className="flex items-end gap-[2px] h-3.5 w-3.5 mb-[1px]">
        <div className="w-[3px] bg-white animate-[music-bar-1_0.6s_ease-in-out_infinite]" />
        <div className="w-[3px] bg-white animate-[music-bar-2_0.6s_ease-in-out_infinite]" />
        <div className="w-[3px] bg-white animate-[music-bar-3_0.6s_ease-in-out_infinite]" />
    </div>
);

const formatDuration = (seconds, title) => {
    const duration = Number(seconds);
    if ((!Number.isFinite(duration) || duration <= 0) && (title || '').toLowerCase().includes('live')) {
        return <span className="bg-white/80 backdrop-blur-sm text-black text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider shadow">LIVE</span>;
    }
    if (!Number.isFinite(duration) || duration <= 0) return '--:--';
    const displaySeconds = Math.max(1, Math.round(duration));
    const h = Math.floor(displaySeconds / 3600);
    const m = Math.floor((displaySeconds % 3600) / 60);
    const s = Math.floor(displaySeconds % 60);
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m}:${s.toString().padStart(2, '0')}`;
};

const MediaList = ({
    tracks,
    onPlay,
    showIndex = false,
    useAlbumArt = true,
    contextMenu = true
}) => {
    const { currentTrack, isPlaying, favorites, toggleFavorite, settings } = useStore(useShallow(state => ({
        currentTrack: state.currentTrack,
        isPlaying: state.isPlaying,
        favorites: state.favorites,
        toggleFavorite: state.toggleFavorite,
        settings: state.settings,
    })));
    const [hoverIndex, setHoverIndex] = useState(null);
    const favoriteTrackIds = useMemo(() => new Set(favorites.map(track => track.id)), [favorites]);
    const showTrackNumbers = Boolean(showIndex && settings?.showTrackNumbers);
    const isCompact = Boolean(settings?.compactMode);

    if (!tracks || tracks.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center py-12 text-gray-400 opacity-60">
                <FiMusic className="text-4xl mb-3" />
                <p>No tracks found</p>
            </div>
        );
    }

    return (
        <div className="flex flex-col w-full pb-4">
            {/* Note: Header is now handled by parent view (PlaylistDetail), but MediaList can still be used standalone. */}
            <div className="flex flex-col">
                {tracks.map((track, index) => {
                    const isCurrent = currentTrack?.id === track.id;
                    const isPlayingCurrent = isCurrent && isPlaying;
                    const isTrackFavorite = favoriteTrackIds.has(track.id);
                    const isHovered = hoverIndex === index;
                    const rowSpacing = isCompact ? 'gap-2 sm:gap-3 px-2 sm:px-3 py-1' : 'gap-2 sm:gap-4 px-2 sm:px-4 py-2';
                    const artworkSize = isCompact ? 'w-8 h-8' : 'w-10 h-10';
                    const titleSize = isCompact ? 'text-sm' : 'text-sm sm:text-base';
                    const artistSize = isCompact ? 'text-xs' : 'text-[13px]';

                    return (
                        <div
                            key={`${track.id}-${index}`}
                            onMouseEnter={() => setHoverIndex(index)}
                            onMouseLeave={() => setHoverIndex(null)}
                            // Spotify Row Style: grid-cols matching the header
                            className={`
                                group grid grid-cols-[auto_1fr_auto] md:grid-cols-[auto_4fr_3fr_auto] ${rowSpacing} items-center rounded-md transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) cursor-default
                                ${isCurrent
                                    ? 'bg-white/10 text-white'
                                    : 'hover:bg-white/5 text-gray-400 hover:text-white'
                                }
                            `}
                        >
                            {/* 1. Index / Play Button */}
                            <div className="w-11 text-center flex justify-center text-sm font-medium">
                                <button
                                    type="button"
                                    aria-label={isPlayingCurrent ? `Now playing ${track.title}` : `Play ${track.title}`}
                                    onClick={(e) => { e.stopPropagation(); onPlay(track, index); }}
                                    className="w-11 h-11 rounded-full flex items-center justify-center text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                                >
                                    {isPlayingCurrent ? (
                                        <EqualizerIcon />
                                    ) : isHovered || !showTrackNumbers ? (
                                        <FiPlay className="fill-current text-sm" />
                                    ) : (
                                        <span className={`tabular-nums text-base ${isCurrent ? 'text-white' : 'text-gray-400'}`}>{index + 1}</span>
                                    )}
                                </button>
                            </div>

                            {/* 2. Title & Artist */}
                            <button
                                type="button"
                                aria-label={`Play ${track.title}`}
                                onClick={() => onPlay(track, index)}
                                className="min-h-11 rounded-md flex items-center gap-4 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                            >
                                {/* Thumbnail (Small) */}
                                {useAlbumArt && (
                                    <div className={`${artworkSize} flex-shrink-0 bg-[#282828] shadow-sm`}>
                                        <img
                                            src={track.thumbnail}
                                            alt=""
                                            className="w-full h-full object-cover"
                                            loading="lazy"
                                        />
                                    </div>
                                )}

                                <div className="flex flex-col justify-center min-w-0">
                                    <span
                                        className={`${titleSize} font-normal truncate ${isCurrent ? 'text-white' : 'text-white'}`}
                                        title={track.title}
                                    >
                                        {track.title}
                                    </span>
                                    <span
                                        className={`${artistSize} font-medium font-['Outfit'] text-[#b3b3b3] tracking-wide group-hover:text-white transition-colors truncate`}
                                        title={track.artist}
                                    >
                                        {track.artist}
                                    </span>
                                </div>
                            </button>

                            {/* 3. Album (Hidden on mobile) */}
                            <div className="hidden md:flex items-center min-w-0">
                                <span
                                    className="text-sm text-gray-400 truncate hover:text-white hover:underline cursor-pointer"
                                    title={track.album || track.title}
                                >
                                    {track.album || track.title /* Fallback for unknown album */}
                                </span>
                            </div>

                            {/* 4. Duration & Actions */}
                            <div className="flex items-center justify-end gap-2 sm:gap-3 min-w-[96px] sm:min-w-[128px]">
                                <button
                                    type="button"
                                    aria-label={isTrackFavorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
                                    aria-pressed={isTrackFavorite}
                                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-opacity duration-200 hover:text-white focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black ${isTrackFavorite ? 'opacity-100 text-white' : 'md:opacity-0 opacity-100 md:group-hover:opacity-100 md:group-focus-within:opacity-100 text-gray-400'}`}
                                    onClick={(e) => { e.stopPropagation(); toggleFavorite(track); }}
                                >
                                    {isTrackFavorite ? <FaHeart /> : <FiHeart />}
                                </button>

                                <span className="hidden sm:inline text-sm tabular-nums font-[400] text-gray-400">
                                    {formatDuration(track.duration || 0)}
                                </span>

                                <div className="transition-opacity duration-200 md:opacity-0 opacity-100 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                                    <SongMenu track={track} className="text-gray-400 hover:text-white focus-visible:opacity-100" />
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default MediaList;
