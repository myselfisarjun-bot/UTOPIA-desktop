import React, { useEffect, useMemo, useState } from 'react';
import { searchPlaylists } from '../../utils/api';
import useStore from '../../store/useStore';
import { FiPlay, FiMusic, FiChevronRight, FiChevronLeft } from 'react-icons/fi';

const PLAYLIST_GRID_PAGE_SIZE = 5;

const PlaylistGridSection = ({ title, query, count = 10 }) => {
    const [playlists, setPlaylists] = useState([]);
    const [loading, setLoading] = useState(true);
    const [activePage, setActivePage] = useState(0);
    const setCurrentView = useStore(state => state.setCurrentView);

    useEffect(() => {
        let isActive = true;

        const fetchPlaylists = async () => {
            setLoading(true);
            setActivePage(0);

            if (!query) {
                setPlaylists([]);
                setLoading(false);
                return;
            }

            try {
                const results = await searchPlaylists(query, count);
                if (isActive) {
                    setPlaylists(Array.isArray(results) ? results : []);
                }
            } catch (error) {
                if (isActive) {
                    console.error(`Failed to fetch playlists for query "${query}":`, error);
                    setPlaylists([]);
                }
            } finally {
                if (isActive) {
                    setLoading(false);
                }
            }
        };

        fetchPlaylists();

        return () => {
            isActive = false;
        };
    }, [query, count]);

    const pageCount = Math.ceil(playlists.length / PLAYLIST_GRID_PAGE_SIZE);
    const currentPage = Math.min(activePage, Math.max(pageCount - 1, 0));
    const visiblePlaylists = useMemo(
        () => playlists.slice(
            currentPage * PLAYLIST_GRID_PAGE_SIZE,
            currentPage * PLAYLIST_GRID_PAGE_SIZE + PLAYLIST_GRID_PAGE_SIZE
        ),
        [currentPage, playlists]
    );
    const canGoPrevious = currentPage > 0;
    const canGoNext = currentPage < pageCount - 1;

    if (!loading && playlists.length === 0) return null;

    const goToPreviousPage = () => {
        setActivePage((page) => Math.max(page - 1, 0));
    };

    const goToNextPage = () => {
        setActivePage((page) => Math.min(page + 1, pageCount - 1));
    };

    return (
        <section className="mb-12 animate-enter">
            <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-white tracking-tight">{title}</h2>

                <div className="flex gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
                    <button
                        type="button"
                        aria-label={`Previous ${title} playlists`}
                        disabled={loading || !canGoPrevious}
                        onClick={goToPreviousPage}
                        className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-white/5 disabled:cursor-not-allowed flex items-center justify-center text-white transition-colors"
                    >
                        <FiChevronLeft />
                    </button>
                    <button
                        type="button"
                        aria-label={`Next ${title} playlists`}
                        disabled={loading || !canGoNext}
                        onClick={goToNextPage}
                        className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-white/5 disabled:cursor-not-allowed flex items-center justify-center text-white transition-colors"
                    >
                        <FiChevronRight />
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                {loading ? (
                    [...Array(5)].map((_, index) => (
                        <div key={index} className="flex flex-col gap-3 animate-pulse">
                            <div className="aspect-square rounded-xl bg-white/5" />
                            <div className="h-4 bg-white/5 rounded w-3/4" />
                            <div className="h-3 bg-white/5 rounded w-1/2" />
                        </div>
                    ))
                ) : (
                    visiblePlaylists.map((playlist, index) => (
                        <button
                            type="button"
                            key={`${playlist.id}-${index}`}
                            aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                            onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                            className="group cursor-pointer flex flex-col gap-3 relative hover-spring text-left"
                            style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'both' }}
                        >
                            {/* Square Image Card */}
                            <div className="relative aspect-square rounded-xl overflow-hidden bg-[#222] shadow-lg border-white/5 glass-panel">
                                {playlist.thumbnail || playlist.thumbnails?.[0]?.url ? (
                                    <img
                                        src={playlist.thumbnail || playlist.thumbnails?.[0]?.url}
                                        alt={playlist.title}
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                        loading="lazy"
                                    />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center text-white/20">
                                        <FiMusic size={40} />
                                    </div>
                                )}

                                {/* Hover Overlay with Play Button */}
                                <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity duration-300 flex items-center justify-center backdrop-blur-[2px]">
                                    <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center transform scale-50 group-hover:scale-100 transition-all duration-300 shadow-xl hover:scale-110">
                                        <FiPlay className="ml-1 fill-current" size={24} />
                                    </div>
                                </div>
                            </div>

                            {/* Info */}
                            <div className="px-1">
                                <h3
                                    className="text-white font-bold text-[15px] leading-tight line-clamp-1 mb-1 group-hover:text-white group-hover:underline underline-offset-4 decoration-white/30"
                                    title={playlist.title}
                                >
                                    {playlist.title}
                                </h3>
                                <p
                                    className="text-gray-400 text-xs font-medium uppercase tracking-wider line-clamp-1"
                                    title={playlist.author?.name || playlist.channelTitle || "YouTube Music"}
                                >
                                    {playlist.author?.name || playlist.channelTitle || "YouTube Music"}
                                </p>
                            </div>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
};

export default PlaylistGridSection;
