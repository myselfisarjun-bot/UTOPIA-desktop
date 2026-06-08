import { useMemo } from 'react';
import { FiMusic, FiPlay, FiHeart, FiPlus } from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import playlistLogo from '@logos/playlist_logo.png';

const Playlists = () => {
    const { playlists, favoritePlaylists, setCurrentView, toggleFavoritePlaylist, setCreatePlaylistModalOpen } = useStore(useShallow(state => ({
        playlists: state.playlists,
        favoritePlaylists: state.favoritePlaylists,
        setCurrentView: state.setCurrentView,
        toggleFavoritePlaylist: state.toggleFavoritePlaylist,
        setCreatePlaylistModalOpen: state.setCreatePlaylistModalOpen,
    })));
    const favoritePlaylistIds = useMemo(() => new Set(favoritePlaylists.map(playlist => playlist.id)), [favoritePlaylists]);

    return (
        <div className="h-full flex flex-col overflow-hidden animate-fade-in">
            {/* Header */}
            <div className="p-8 flex flex-wrap items-center gap-6 border-b border-white/5">
                <div className="w-20 h-20 rounded-2xl bg-white flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.2)]">
                    <img src={playlistLogo} alt="Playlist Logo" className="w-12 h-12 object-contain" />
                </div>
                <div className="min-w-0 flex-1">
                    <h2 className="text-4xl font-black text-white tracking-tight mb-1">
                        Your Playlists
                    </h2>
                    <p className="text-sm text-gray-400 font-medium tracking-wide">
                        {playlists.length} collections curated by you
                    </p>
                </div>
                <button
                    type="button"
                    aria-label="Create playlist"
                    onClick={() => setCreatePlaylistModalOpen(true)}
                    className="min-h-[44px] px-5 rounded-full bg-white text-black text-sm font-black hover:scale-105 active:scale-95 transition-transform flex items-center gap-2"
                >
                    <FiPlus size={18} />
                    Create
                </button>
            </div>

            {playlists.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
                    <div className="w-24 h-24 rounded-full bg-white/5 flex items-center justify-center mb-6">
                        <FiMusic className="text-5xl text-white/20" />
                    </div>
                    <h3 className="text-2xl font-bold text-white mb-2">No Playlists Yet</h3>
                    <p className="text-gray-400 font-medium mb-8">Create your first playlist to get started.</p>
                    <button
                        type="button"
                        onClick={() => setCreatePlaylistModalOpen(true)}
                        className="min-h-[44px] px-5 rounded-full bg-white text-black text-sm font-black hover:scale-105 active:scale-95 transition-transform flex items-center gap-2"
                    >
                        <FiPlus size={18} />
                        Create playlist
                    </button>
                </div>
            ) : (
                <div className="flex-1 overflow-y-auto p-8 pt-0 hover-scrollbar">
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6 pt-8">
                        {playlists.map((playlist) => (
                            <div
                                key={playlist.id}
                                className="group relative"
                            >
                                <button
                                    type="button"
                                    aria-label={`Open playlist ${playlist.title}`}
                                    onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                                    className="block w-full text-left cursor-pointer"
                                >
                                    <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/5 bg-white/5 shadow-lg group-hover:shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-all duration-300 group-hover:-translate-y-1">
                                        {playlist.thumbnail ? (
                                            <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center bg-white/5">
                                                <FiMusic className="text-5xl text-white/20 group-hover:text-white/40 transition-colors" />
                                            </div>
                                        )}

                                        {/* Play Overlay */}
                                        <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
                                            <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-[0_0_20px_rgba(255,255,255,0.3)] transform scale-50 group-hover:scale-100 transition-all duration-300">
                                                <FiPlay className="fill-current text-xl ml-1" />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="px-1 pr-10 relative">
                                        <h3 className="font-bold text-base truncate text-white mb-1 group-hover:underline transition-all underline-offset-4">
                                            {playlist.title}
                                        </h3>
                                        <p className="text-xs text-gray-400 font-medium truncate">
                                            {(playlist.songs?.length || playlist.songIds?.length || 0)} tracks
                                        </p>
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    aria-label={favoritePlaylistIds.has(playlist.id) ? `Remove ${playlist.title} from favorite playlists` : `Add ${playlist.title} to favorite playlists`}
                                    onClick={() => toggleFavoritePlaylist(playlist)}
                                    className="absolute top-3 right-3 h-[44px] w-[44px] min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/60 text-gray-300 hover:text-red-500 transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100"
                                >
                                    {favoritePlaylistIds.has(playlist.id) ? (
                                        <FaHeart className="text-red-500" />
                                    ) : (
                                        <FiHeart />
                                    )}
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Playlists;
