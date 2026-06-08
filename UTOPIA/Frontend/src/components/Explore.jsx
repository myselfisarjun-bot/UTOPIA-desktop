import { useCallback, useEffect, useRef, useState } from 'react';
import { FiCompass, FiMusic, FiTrendingUp, FiActivity, FiSmile } from 'react-icons/fi';
import useStore from '../store/useStore';
import { searchPlaylists, searchVideos } from '../utils/api';

const Explore = () => {
    const setCurrentView = useStore(state => state.setCurrentView);
    const [categories, setCategories] = useState({
        newReleases: { title: 'New Releases', icon: FiTrendingUp, items: [] },
        charts: { title: 'Top Charts', icon: FiActivity, items: [] },
        moods: { title: 'Moods & Genres', icon: FiSmile, items: [] },
    });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const mountedRef = useRef(false);

    const fetchCategories = useCallback(async (options = {}) => {
        const isActive = options.isActive || (() => mountedRef.current);

        setLoading(true);
        setError('');

        try {
            const [newReleases, charts, moods] = await Promise.allSettled([
                searchPlaylists('New Music 2024', 8),
                searchPlaylists('Top 50 Global Songs', 8),
                searchPlaylists('Chill Lofi Focus Music', 8),
            ]);

            const nextCategories = {
                newReleases: {
                    title: 'New Releases',
                    icon: FiTrendingUp,
                    items: newReleases.status === 'fulfilled' ? newReleases.value : [],
                },
                charts: {
                    title: 'Top Charts',
                    icon: FiActivity,
                    items: charts.status === 'fulfilled' ? charts.value : [],
                },
                moods: {
                    title: 'Moods & Genres',
                    icon: FiSmile,
                    items: moods.status === 'fulfilled' ? moods.value : [],
                },
            };

            if (!isActive()) return;

            setCategories(nextCategories);

            const failedSources = [newReleases, charts, moods].filter((result) => result.status === 'rejected');
            const hasContent = Object.values(nextCategories).some((category) => category.items.length > 0);

            if (failedSources.length > 0) {
                console.warn('[Explore] Some explore sources failed:', failedSources.map((result) => result.reason?.message || result.reason));
            }

            if (!hasContent) {
                setError('Explore content is unavailable right now. Check the backend connection and try again.');
            }
        } catch (error) {
            if (!isActive()) return;

            console.error('Failed to fetch explore content:', error);
            setError('Explore content is unavailable right now. Check the backend connection and try again.');
            setCategories({
                newReleases: { title: 'New Releases', icon: FiTrendingUp, items: [] },
                charts: { title: 'Top Charts', icon: FiActivity, items: [] },
                moods: { title: 'Moods & Genres', icon: FiSmile, items: [] },
            });
        } finally {
            if (isActive()) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        let isActive = true;
        fetchCategories({ isActive: () => isActive });

        return () => {
            isActive = false;
        };
    }, [fetchCategories]);

    const openPlaylist = (playlist) => {
        setCurrentView(`playlist/${playlist.id}`);
    };

    return (
        <div className="h-full flex flex-col overflow-hidden animate-fade-in">
            {/* Header */}
            <div className="p-5 sm:p-8 flex items-center gap-4 sm:gap-6 mb-2">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white flex items-center justify-center shadow-[0_0_30px_rgba(255,255,255,0.2)] flex-shrink-0">
                    <FiCompass className="text-2xl sm:text-3xl text-black" />
                </div>
                <div>
                    <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-1">
                        Explore
                    </h2>
                    <p className="text-sm text-gray-400 font-medium tracking-wide uppercase">
                        Discover new frequencies
                    </p>
                </div>
            </div>

            {loading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-4">
                    <div className="w-12 h-12 border-4 border-white/10 border-t-white rounded-full animate-spin"></div>
                    <p className="text-gray-400 text-xs font-bold uppercase tracking-widest animate-pulse">Scanning the ether...</p>
                </div>
            ) : error ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-white/5 flex items-center justify-center border border-white/10">
                        <FiCompass className="text-3xl text-white/60" />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-white mb-2">Explore unavailable</h3>
                        <p className="text-sm text-gray-400 max-w-md">{error}</p>
                    </div>
                    <button
                        type="button"
                        onClick={fetchCategories}
                        className="min-h-11 px-5 rounded-full bg-white text-black text-sm font-black hover:scale-105 active:scale-95 transition-transform"
                    >
                        Retry
                    </button>
                </div>
            ) : Object.values(categories).every((category) => category.items.length === 0) ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-white/5 flex items-center justify-center border border-white/10">
                        <FiMusic className="text-3xl text-white/50" />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-white mb-2">No explore results</h3>
                        <p className="text-sm text-gray-400 max-w-md">Try again later when fresh discovery content is available.</p>
                    </div>
                </div>
            ) : (
                <div className="flex-1 overflow-y-auto p-5 sm:p-8 pt-0 hover-scrollbar space-y-12">
                    {Object.entries(categories).map(([key, category]) => (category.items.length > 0 && (
                        <section key={key} className="animate-slide-up" style={{ animationDelay: '100ms' }}>
                            <div className="flex items-center gap-3 mb-6 border-b border-white/5 pb-2">
                                <category.icon className="text-xl text-white" />
                                <h3 className="text-xl font-bold text-white tracking-tight">
                                    {category.title}
                                </h3>
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                                {category.items.map((playlist) => (
                                    <button
                                        type="button"
                                        key={playlist.id}
                                        aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                                        onClick={() => openPlaylist(playlist)}
                                        className="group cursor-pointer relative text-left"
                                    >
                                        <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/5 bg-white/5 shadow-lg group-hover:shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-all duration-300 group-hover:-translate-y-1">
                                            {playlist.thumbnail ? (
                                                <img
                                                    src={playlist.thumbnail}
                                                    alt={playlist.title}
                                                    className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                                                />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center bg-white/5">
                                                    <FiMusic className="text-4xl text-white/20" />
                                                </div>
                                            )}

                                            <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
                                                <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-lg transform scale-50 group-hover:scale-100 transition-all duration-300">
                                                    <FiCompass size={24} />
                                                </div>
                                            </div>
                                        </div>
                                        <div className="px-1">
                                            <h4 className="font-bold text-base truncate text-white group-hover:underline transition-colors mb-1">
                                                {playlist.title}
                                            </h4>
                                            <p className="text-xs text-gray-400 font-medium truncate">
                                                {playlist.itemCount ? `${playlist.itemCount} tracks` : 'Playlist'}
                                            </p>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )))}
                </div>
            )}
        </div>
    );
};

export default Explore;
