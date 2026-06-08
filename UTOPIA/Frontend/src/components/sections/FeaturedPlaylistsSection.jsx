import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { searchPlaylists } from '../../utils/api';
import useStore from '../../store/useStore';
import { FiPlay, FiMusic, FiChevronRight, FiChevronLeft } from 'react-icons/fi';
import { createAsyncSectionResource } from '../../utils/asyncSectionResource';

const FEATURED_PAGE_SIZE = 5;
const FEATURED_SKELETON_KEYS = ['featured-skeleton-1', 'featured-skeleton-2', 'featured-skeleton-3', 'featured-skeleton-4', 'featured-skeleton-5'];

const featuredPlaylistsResource = createAsyncSectionResource({
    errorMessage: 'Featured playlists are unavailable right now.',
    load: async () => {
        const results = await searchPlaylists('top music playlists', 20);
        return Array.isArray(results) ? results : [];
    },
});

const FeaturedPlaylistsSection = () => {
    const [activePage, setActivePage] = useState(0);
    const setCurrentView = useStore(state => state.setCurrentView);
    const snapshot = useSyncExternalStore(
        featuredPlaylistsResource.subscribe,
        featuredPlaylistsResource.getSnapshot,
        featuredPlaylistsResource.getSnapshot
    );

    useEffect(() => {
        void featuredPlaylistsResource.load();
    }, []);

    const { status, data: playlists, error } = snapshot;
    const pageCount = Math.ceil(playlists.length / FEATURED_PAGE_SIZE);
    const currentPage = Math.min(activePage, Math.max(pageCount - 1, 0));
    const visiblePlaylists = useMemo(
        () => playlists.slice(
            currentPage * FEATURED_PAGE_SIZE,
            currentPage * FEATURED_PAGE_SIZE + FEATURED_PAGE_SIZE
        ),
        [currentPage, playlists]
    );
    const canGoPrevious = currentPage > 0;
    const canGoNext = currentPage < pageCount - 1;

    if (status === 'idle' || status === 'loading') {
        return (
            <section className="mb-24" aria-label="Loading featured playlists">
                <div className="mb-6 h-8 w-64 rounded bg-white/5 animate-pulse" />
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                    {FEATURED_SKELETON_KEYS.map((key) => (
                        <div key={key} className="flex flex-col gap-3 animate-pulse">
                            <div className="aspect-square rounded-lg bg-white/5" />
                            <div className="h-4 w-3/4 rounded bg-white/5" />
                            <div className="h-3 w-1/2 rounded bg-white/5" />
                        </div>
                    ))}
                </div>
            </section>
        );
    }

    if (status === 'error') {
        return (
            <section className="mb-24 rounded-2xl border border-white/10 bg-white/[0.03] p-8">
                <h2 className="mb-2 text-xl font-bold text-white">Featured playlists unavailable</h2>
                <p className="text-sm text-gray-400">{error}</p>
            </section>
        );
    }

    if (playlists.length === 0) {
        return (
            <section className="mb-24 rounded-2xl border border-white/10 bg-white/[0.03] p-8">
                <h2 className="mb-2 text-xl font-bold text-white">Featured playlists</h2>
                <p className="text-sm text-gray-400">Featured playlists will appear when the catalog returns matches.</p>
            </section>
        );
    }

    const goToPreviousPage = () => {
        setActivePage((page) => Math.max(page - 1, 0));
    };

    const goToNextPage = () => {
        setActivePage((page) => Math.min(page + 1, pageCount - 1));
    };

    return (
        <section className="mb-24">
            <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-white underline underline-offset-8 decoration-white/20">Featured playlists for you</h2>

                <div className="flex gap-2">
                    <button
                        type="button"
                        aria-label="Previous featured playlists"
                        disabled={!canGoPrevious}
                        onClick={goToPreviousPage}
                        className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-white/5 disabled:cursor-not-allowed flex items-center justify-center text-white transition-colors"
                    >
                        <FiChevronLeft />
                    </button>
                    <button
                        type="button"
                        aria-label="Next featured playlists"
                        disabled={!canGoNext}
                        onClick={goToNextPage}
                        className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-white/5 disabled:cursor-not-allowed flex items-center justify-center text-white transition-colors"
                    >
                        <FiChevronRight />
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                {visiblePlaylists.map((playlist) => (
                    <button
                        type="button"
                        key={playlist.id || playlist.title}
                        aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                        onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                        className="group cursor-pointer flex flex-col gap-3 text-left"
                    >
                        {/* Square Image Card */}
                        <div className="relative aspect-square rounded-lg overflow-hidden bg-[#222]">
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
                                <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center transform scale-50 group-hover:scale-100 transition-transform duration-300 shadow-xl">
                                    <FiPlay className="ml-1" size={24} />
                                </div>
                            </div>
                        </div>

                        {/* Info */}
                        <div>
                            <h3
                                className="text-white font-bold text-[15px] leading-tight line-clamp-2 mb-1 group-hover:underline"
                                title={playlist.title}
                            >
                                {playlist.title}
                            </h3>
                            <p
                                className="text-gray-400 text-sm line-clamp-2"
                                title={(playlist.author?.name || playlist.channelTitle || "YouTube Music") + (playlist.itemCount ? ` • ${playlist.itemCount} tracks` : '')}
                            >
                                {playlist.author?.name || playlist.channelTitle || "YouTube Music"}
                                {playlist.itemCount ? ` • ${playlist.itemCount} tracks` : ''}
                            </p>
                        </div>
                    </button>
                ))}
            </div>
        </section>
    );
};

export default FeaturedPlaylistsSection;
