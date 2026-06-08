import { useState, useEffect, useRef } from 'react';
import { FiPlay, FiShuffle, FiTrash2, FiClock, FiLoader, FiHeart, FiDownload, FiMoreHorizontal, FiSearch, FiX } from 'react-icons/fi';
import { FaHeart, FaPlay } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { getYouTubePlaylist } from '../utils/api';
import { writeTextToClipboard } from '../utils/clipboard';
import SongMenu from './SongMenu';
import MediaList from './MediaList';

const formatTime = (seconds) => {
    if (!seconds) return '0:00';
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hours > 0) {
        return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const normalizePlaylistTitleForCompare = (value) => (
    String(value || '').replace(/\s+/g, ' ').trim().toLowerCase()
);

const PlaylistDetail = ({ playlistId }) => {
    const {
        setCurrentView,
        setQueue,
        playTrack,
        localTracks,
        favorites,
        recentlyPlayed,
        searchResults,
        toggleFavoritePlaylist,
        isFavoritePlaylist,
        renamePlaylist,
        removeTrackFromPlaylist,
        playlists,
        deletePlaylist,
        showToast
    } = useStore(useShallow(state => ({
        setCurrentView: state.setCurrentView,
        setQueue: state.setQueue,
        playTrack: state.playTrack,
        localTracks: state.localTracks,
        favorites: state.favorites,
        recentlyPlayed: state.recentlyPlayed,
        searchResults: state.searchResults,
        toggleFavoritePlaylist: state.toggleFavoritePlaylist,
        isFavoritePlaylist: state.isFavoritePlaylist,
        renamePlaylist: state.renamePlaylist,
        removeTrackFromPlaylist: state.removeTrackFromPlaylist,
        playlists: state.playlists,
        deletePlaylist: state.deletePlaylist,
        showToast: state.showToast,
    })));

    const [playlist, setPlaylist] = useState(null);
    const [tracks, setTracks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
    const [titleInput, setTitleInput] = useState('');
    const [renameError, setRenameError] = useState('');
    const [isPlaylistSearchOpen, setIsPlaylistSearchOpen] = useState(false);
    const [playlistSearchQuery, setPlaylistSearchQuery] = useState('');
    const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);
    const actionsMenuRef = useRef(null);
    const isCancellingRenameRef = useRef(false);

    // Load playlist and resolve tracks
    useEffect(() => {
        let isActive = true;

        const loadPlaylist = async () => {
            setLoading(true);

            // 1. Try local playlist first
            const pl = playlists.find(p => p.id === playlistId);

            if (pl) {
                if (!isActive) return;

                setPlaylist(pl);
                setTitleInput(pl.title);

                // New format: playlist.songs array contains full track data with duration
                if (pl.songs && pl.songs.length > 0) {
                    setTracks(pl.songs);
                } else if (pl.songIds && pl.songIds.length > 0) {
                    // Legacy format: resolve songIds to tracks from known sources
                    const allKnownTracks = [
                        ...localTracks,
                        ...favorites,
                        ...recentlyPlayed,
                        ...(searchResults || [])
                    ];

                    const resolvedTracks = pl.songIds.map(id => {
                        return allKnownTracks.find(t => t.id === id) || { id, title: 'Unknown Track', artist: 'Unknown', duration: 0 };
                    });
                    setTracks(resolvedTracks);
                } else {
                    setTracks([]);
                }
                setLoading(false);
            } else {
                // 2. Try online playlist if not local (e.g. from Explore)
                try {
                    const ytPlaylist = await getYouTubePlaylist(playlistId);
                    if (!isActive) return;

                    if (ytPlaylist) {
                        setPlaylist({
                            id: playlistId,
                            title: ytPlaylist.title,
                            description: 'YouTube Playlist',
                            thumbnail: ytPlaylist.videos[0]?.thumbnail || ''
                        });
                        setTracks(ytPlaylist.videos);
                    } else {
                        setCurrentView('home');
                    }
                } catch (error) {
                    if (!isActive) return;

                    console.error('Failed to load online playlist:', error);
                    setCurrentView('home');
                } finally {
                    if (isActive) {
                        setLoading(false);
                    }
                }
            }
        };

        loadPlaylist();
        return () => {
            isActive = false;
        };
    }, [playlistId, localTracks, favorites, recentlyPlayed, searchResults, playlists, setCurrentView]);

    useEffect(() => {
        if (!isActionsMenuOpen) return undefined;

        const handlePointerDown = (event) => {
            if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target)) {
                setIsActionsMenuOpen(false);
            }
        };

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setIsActionsMenuOpen(false);
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isActionsMenuOpen]);

    const handlePlay = () => {
        if (tracks.length === 0) return;
        setQueue(tracks, 0);
        playTrack(tracks[0]);
    };

    const handleDelete = () => {
        deletePlaylist(playlistId);
        setIsConfirmingDelete(false);
        setCurrentView('library');
    };

    const handleRename = () => {
        const nextTitle = titleInput.replace(/\s+/g, ' ').trim();
        if (!nextTitle) {
            setRenameError('Playlist title is required.');
            return;
        }

        const duplicateTitle = playlists.some((candidate) => (
            candidate.id !== playlistId &&
            normalizePlaylistTitleForCompare(candidate.title) === normalizePlaylistTitleForCompare(nextTitle)
        ));
        if (duplicateTitle) {
            setRenameError('A playlist with this title already exists.');
            return;
        }

        if (nextTitle !== playlist.title) {
            const renamedPlaylist = renamePlaylist(playlistId, nextTitle);
            const resolvedTitle = renamedPlaylist?.title || nextTitle;
            setPlaylist({ ...playlist, title: resolvedTitle });
            setTitleInput(resolvedTitle);
        }
        setRenameError('');
        setIsEditingTitle(false);
    };

    const handleCancelRename = () => {
        isCancellingRenameRef.current = true;
        setTitleInput(playlist.title);
        setRenameError('');
        setIsEditingTitle(false);
    };

    const handleDownloadUnavailable = () => {
        showToast('Playlist download is unavailable for this source.', 'info');
    };

    const handleCopyPlaylistLink = async () => {
        const shareText = playlistId.startsWith('PL')
            ? `https://www.youtube.com/playlist?list=${playlistId}`
            : `UTOPIA playlist: ${playlist.title} (${playlist.id})`;

        const copied = await writeTextToClipboard(shareText);
        showToast(copied ? 'Playlist link copied' : 'Failed to copy playlist link', copied ? 'success' : 'error');
        setIsActionsMenuOpen(false);
    };

    const normalizedPlaylistSearch = playlistSearchQuery.trim().toLowerCase();
    const visibleTracks = normalizedPlaylistSearch
        ? tracks.filter((track) => [
            track.title,
            track.artist,
            track.album,
            track.channel,
        ].some((value) => String(value || '').toLowerCase().includes(normalizedPlaylistSearch)))
        : tracks;

    const totalDuration = tracks.reduce((acc, curr) => acc + (curr.duration || 0), 0);
    const totalDurationStr = (() => {
        const hrs = Math.floor(totalDuration / 3600);
        const mins = Math.floor((totalDuration % 3600) / 60);
        if (hrs > 0) return `${hrs} hr ${mins} min`;
        return `${mins} min`;
    })();

    if (loading) return (
        <div className="flex-1 flex flex-col items-center justify-center text-gray-400">
            <FiLoader className="text-4xl animate-spin mb-4" />
            <p className="font-medium">Loading playlist...</p>
        </div>
    );

    if (!playlist) return null;

    const canEditPlaylist = playlists.some(p => p.id === playlistId);

    return (
        <div className="h-full flex flex-col w-full relative animate-enter">

            {/* 1. Adaptive Header Background */}
            <div
                className="absolute inset-x-0 top-0 h-[340px] bg-gradient-to-b from-[#555] to-[#121212] opacity-80 pointer-events-none transition-colors duration-1000 ease-in-out z-0"
                style={{
                    // Simple trick: mix a base gray with the image via pseudo-element if possible, 
                    // but here we default to a pleasant gray scale.
                    // Ideally we'd use color extraction. For now, let's trust the gradient.
                    //  background: playlist.thumbnail ? `linear-gradient(to bottom, rgba(0,0,0,0.5), #121212), url(${playlist.thumbnail})` : undefined
                    // Actually, let's use a nice dark gradient that looks premium
                    backgroundImage: playlist.thumbnail
                        ? `linear-gradient(to bottom, rgba(0,0,0,0.3) 0%, #121212 100%), linear-gradient(to bottom, inherit, transparent), url(${playlist.thumbnail})`
                        : 'linear-gradient(to bottom, #444, #121212)',
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    filter: 'blur(8px) brightness(0.4)',
                    transform: 'scale(1.2)' // prevent blur edges
                }}
            />

            {/* 2. Playlist Header Content */}
            <div className="relative z-10 px-4 sm:px-8 pt-6 pb-6 w-full max-w-[1920px] mx-auto flex flex-col sm:flex-row items-start sm:items-end gap-5 sm:gap-6 min-h-[300px] sm:h-[340px] shadow-[0_4px_60px_rgba(0,0,0,0.5)]">
                {/* Thumbnail */}
                <div className="w-36 h-36 sm:w-52 sm:h-52 shadow-[0_4px_60px_rgba(0,0,0,0.5)] box-border flex-shrink-0 relative group">
                    {playlist.thumbnail ? (
                        <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover shadow-2xl" />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center bg-[#282828] text-gray-500 shadow-2xl">
                            <span className="text-6xl font-bold">{playlist.title.charAt(0)}</span>
                        </div>
                    )}
                </div>

                {/* Metadata */}
                <div className="flex flex-col gap-2 min-w-0 w-full">
                    <span className="text-xs font-bold uppercase tracking-wider text-white mb-1">
                        {playlist.description === 'YouTube Playlist' ? 'Public Playlist' : 'Playlist'}
                    </span>

                    {/* Editable Title */}
                    {isEditingTitle ? (
                        <div className="w-full">
                            <input
                                type="text"
                                aria-label="Playlist title"
                                value={titleInput}
                                onChange={(e) => {
                                    setTitleInput(e.target.value);
                                    if (renameError) setRenameError('');
                                }}
                                onBlur={() => {
                                    if (isCancellingRenameRef.current) {
                                        isCancellingRenameRef.current = false;
                                        return;
                                    }
                                    handleRename();
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleRename();
                                    }
                                    if (e.key === 'Escape') {
                                        e.preventDefault();
                                        handleCancelRename();
                                    }
                                }}
                                maxLength={80}
                                aria-invalid={Boolean(renameError)}
                                aria-describedby={renameError ? 'playlist-title-error' : undefined}
                                className="bg-transparent border-none outline-none text-white font-black text-4xl sm:text-6xl md:text-8xl tracking-tighter w-full"
                            />
                            {renameError && (
                                <p id="playlist-title-error" role="alert" className="mt-2 text-sm font-bold text-red-300">
                                    {renameError}
                                </p>
                            )}
                        </div>
                    ) : (
                        <h1
                            className={`text-white font-black text-4xl sm:text-6xl md:text-8xl tracking-tighter line-clamp-2 leading-none pb-2 break-words ${canEditPlaylist ? 'cursor-pointer' : 'cursor-default'}`}
                            title={playlist.title}
                        >
                            {canEditPlaylist ? (
                                <button
                                    type="button"
                                    className="text-left hover:underline decoration-white/30 underline-offset-8"
                                    onClick={() => {
                                        setTitleInput(playlist.title);
                                        setRenameError('');
                                        setIsEditingTitle(true);
                                    }}
                                >
                                    {playlist.title}
                                </button>
                            ) : playlist.title}
                        </h1>
                    )}

                    {/* Description & Stats */}
                    <div className="mt-2 text-sm font-medium text-gray-300 flex flex-wrap items-center gap-1">
                        <span className="text-white font-bold hover:underline cursor-pointer">
                            {playlist.channel || 'You'}
                        </span>
                        <span className="text-[10px]">•</span>
                        <span className="text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tabular-nums">{tracks.length} songs</span>
                        {tracks.length > 0 && <span className="w-1 h-1 rounded-full bg-white/20" />}
                        {tracks.length > 0 && <span className="text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tabular-nums">{formatTime(tracks.reduce((acc, curr) => acc + (curr.duration || 0), 0))}</span>}
                    </div>
                </div>
            </div>

            {/* 3. Controls & Tracklist */}
            <div className="relative z-10 bg-gradient-to-b from-black/20 to-[#121212] flex-1">
                {/* Action Bar */}
                <div className="px-4 sm:px-8 py-5 sm:py-6 flex flex-wrap items-center gap-5 sm:gap-8">
                    {/* Green Play Button */}
                    <button
                        type="button"
                        aria-label={`Play playlist ${playlist.title}`}
                        onClick={handlePlay}
                        disabled={tracks.length === 0}
                        className="w-14 h-14 bg-white rounded-full flex items-center justify-center text-black hover:scale-105 hover:bg-[#f0f0f0] active:scale-95 disabled:opacity-40 disabled:hover:scale-100 disabled:hover:bg-white disabled:cursor-not-allowed transition-all shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                    >
                        <FaPlay size={20} className="ml-1" />
                    </button>

                    <div className="flex items-center gap-6">
                        <button
                            type="button"
                            aria-label={isFavoritePlaylist(playlist.id) ? `Remove ${playlist.title} from favorite playlists` : `Add ${playlist.title} to favorite playlists`}
                            aria-pressed={isFavoritePlaylist(playlist.id)}
                            onClick={() => toggleFavoritePlaylist(playlist)}
                            className={`w-11 h-11 flex items-center justify-center rounded-full transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212] ${isFavoritePlaylist(playlist.id) ? 'text-white' : 'text-gray-400 hover:text-white'}`}
                        >
                            {isFavoritePlaylist(playlist.id) ? <FaHeart size={32} /> : <FiHeart size={32} />}
                        </button>

                        <button
                            type="button"
                            aria-label="Download playlist"
                            onClick={handleDownloadUnavailable}
                            className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                        >
                            <FiDownload size={24} />
                        </button>

                        <div className="relative" ref={actionsMenuRef}>
                            <button
                                type="button"
                                aria-label="More playlist actions"
                                aria-expanded={isActionsMenuOpen}
                                onClick={() => setIsActionsMenuOpen((open) => !open)}
                                className={`w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212] ${isActionsMenuOpen ? 'text-white' : ''}`}
                            >
                                <FiMoreHorizontal size={24} />
                            </button>

                            {isActionsMenuOpen && (
                                <div className="absolute left-1/2 top-9 z-40 w-52 -translate-x-1/2 rounded-xl border border-white/10 bg-[#181818]/95 py-2 shadow-[0_18px_42px_rgba(0,0,0,0.45)] backdrop-blur-xl">
                                    <button
                                        type="button"
                                        onClick={handleCopyPlaylistLink}
                                        className="w-full min-h-11 px-3 py-2.5 text-left text-sm font-medium text-gray-300 hover:bg-white/5 hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-inset"
                                    >
                                        Copy playlist link
                                    </button>
                                </div>
                            )}
                        </div>

                        {canEditPlaylist && !isConfirmingDelete && (
                            <button
                                type="button"
                                aria-label={`Delete playlist ${playlist.title}`}
                                onClick={() => setIsConfirmingDelete(true)}
                                className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-red-400 hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                            >
                                <FiTrash2 size={24} />
                            </button>
                        )}

                        {canEditPlaylist && isConfirmingDelete && (
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    aria-label={`Confirm delete playlist ${playlist.title}`}
                                    onClick={handleDelete}
                                    className="min-h-11 px-4 rounded-full bg-red-500/20 text-red-200 text-xs font-bold uppercase tracking-wide hover:bg-red-500/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-200/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                                >
                                    Delete
                                </button>
                                <button
                                    type="button"
                                    aria-label="Cancel playlist deletion"
                                    onClick={() => setIsConfirmingDelete(false)}
                                    className="min-h-11 px-4 rounded-full bg-white/10 text-gray-200 text-xs font-bold uppercase tracking-wide hover:bg-white/15 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                                >
                                    Cancel
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="flex-1" />

                    <div className="flex items-center gap-2">
                        {isPlaylistSearchOpen && (
                            <div className="flex min-w-[220px] min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3">
                                <FiSearch size={16} className="text-gray-400" />
                                <input
                                    type="search"
                                    aria-label="Search in playlist"
                                    value={playlistSearchQuery}
                                    onChange={(event) => setPlaylistSearchQuery(event.target.value)}
                                    placeholder="Find in playlist"
                                    className="h-11 min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
                                />
                                {playlistSearchQuery && (
                                    <button
                                        type="button"
                                        aria-label="Clear playlist search"
                                        onClick={() => setPlaylistSearchQuery('')}
                                        className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                                    >
                                        <FiX size={16} />
                                    </button>
                                )}
                            </div>
                        )}
                        <button
                            type="button"
                            aria-label={isPlaylistSearchOpen ? 'Close playlist search' : 'Search in playlist'}
                            onClick={() => {
                                setIsPlaylistSearchOpen((open) => !open);
                                if (isPlaylistSearchOpen) {
                                    setPlaylistSearchQuery('');
                                }
                            }}
                            className={`min-h-11 text-gray-400 hover:text-white transition-colors flex items-center gap-2 text-sm font-medium hover:bg-white/5 px-3 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212] ${isPlaylistSearchOpen ? 'bg-white/10 text-white' : ''}`}
                        >
                            <span>{isPlaylistSearchOpen ? 'Close' : 'Search'}</span>
                            {isPlaylistSearchOpen ? <FiX size={18} /> : <FiSearch size={18} />}
                        </button>
                    </div>
                </div>

                {/* Table Header */}
                <div className="px-4 sm:px-8 sticky top-0 z-20 bg-[#121212] border-b border-white/5 grid grid-cols-[auto_1fr_auto] md:grid-cols-[auto_4fr_3fr_auto] gap-4 py-2 text-sm text-gray-400 font-medium uppercase tracking-wider mb-2">
                    <div className="w-8 text-center">#</div>
                    <div>Title</div>
                    <div className="hidden md:block">Album</div>
                    <div className="w-12 text-center"><FiClock /></div>
                </div>

                {/* Track List */}
                <div className="px-2 sm:px-4">
                    <MediaList
                        tracks={visibleTracks}
                        onPlay={(track, index) => {
                            setQueue(visibleTracks, index);
                            playTrack(track);
                        }}
                        showIndex={true}
                        variant="playlist" // Pass variant to media list for specific styling
                    />
                    {tracks.length > 0 && visibleTracks.length === 0 && (
                        <div className="flex flex-col items-center justify-center py-16 text-center text-gray-400">
                            <FiSearch className="mb-3 text-3xl text-white/30" />
                            <h2 className="mb-1 text-lg font-bold text-white">No matching songs</h2>
                            <p className="text-sm">Try a different title, artist, or album search.</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default PlaylistDetail;
