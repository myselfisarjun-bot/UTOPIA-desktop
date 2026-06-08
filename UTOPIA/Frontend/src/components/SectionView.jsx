import { useCallback, useEffect, useState } from 'react';
import { FiArrowLeft, FiPlay, FiTrendingUp, FiMusic } from 'react-icons/fi';
import { getNewReleases, getTrendingVideos, searchVideos } from '../utils/api';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const isRequestCancelled = (error) => (
    error?.message === 'CANCELLED' ||
    error?.name === 'CanceledError' ||
    error?.code === 'ERR_CANCELED'
);

const SectionView = () => {
    const { currentView, setCurrentView, playTrack } = useStore(useShallow(state => ({
        currentView: state.currentView,
        setCurrentView: state.setCurrentView,
        playTrack: state.playTrack,
    })));
    const type = currentView?.split('/')[1]; // Extract type from "section/trending"

    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [title, setTitle] = useState('');
    const [error, setError] = useState('');

    const fetchData = useCallback(async (options = {}) => {
        const isActive = options.isActive || (() => true);

        setLoading(true);
        setError('');

        try {
            let data = [];
            switch (type) {
                case 'trending':
                    setTitle('Trending Now');
                    data = await getTrendingVideos(100);
                    if (!isActive()) return;
                    break;
                case 'new-releases':
                    setTitle('New Releases');
                    data = await getNewReleases(100);
                    if (!isActive()) return;
                    break;
                case 'mixed':
                    setTitle('Mixed for you');
                    try {
                        const { getSmartMixRecommendations, songProfiles, explorationPool } = await import('../recommendation/engine');
                        if (!isActive()) return;

                        const result = getSmartMixRecommendations(50);

                        if (result.ids && result.ids.length > 0) {
                            data = result.ids.map(id => {
                                const profile = songProfiles.get(id) || explorationPool.get(id)?.profile;
                                if (!profile) return null;
                                return {
                                    id: profile.songId,
                                    title: profile.title,
                                    artist: profile.artist,
                                    thumbnail: profile.thumbnail || profile.thumbnailHigh,
                                    duration: profile.duration || 0,
                                };
                            }).filter(Boolean);
                        }
                    } catch (err) {
                        if (isRequestCancelled(err) || !isActive()) return;
                        console.warn('Smart mix engine load failed, using fallback', err);
                    }

                    if (data.length === 0) {
                        data = await searchVideos('new trending music', 50, { noCancelPrevious: true });
                        if (!isActive()) return;
                    }
                    break;
                default:
                    setTitle('Section');
                    data = [];
            }
            if (isActive()) {
                setItems(data || []);
            }
        } catch (err) {
            if (isRequestCancelled(err) || !isActive()) return;
            console.error('Section fetch failed:', err);
            setItems([]);
            setError('This section is unavailable right now. Check the backend connection and try again.');
        } finally {
            if (isActive()) {
                setLoading(false);
            }
        }
    }, [type]);

    useEffect(() => {
        let isActive = true;
        fetchData({ isActive: () => isActive });

        return () => {
            isActive = false;
        };
    }, [fetchData]);

    const handlePlay = (item) => {
        playTrack({
            id: item.id || item.videoId,
            title: item.title,
            artist: item.artist || item.author?.name,
            thumbnail: item.thumbnail || item.thumbnails?.[0]?.url,
            duration: item.duration || 0,
        });
    };

    return (
        <div className="p-4 sm:p-8 pb-32 w-full max-w-[1600px] mx-auto animate-enter min-h-screen">
            <div className="flex items-center gap-3 sm:gap-4 mb-8">
                <button
                    type="button"
                    aria-label="Back to home"
                    onClick={() => setCurrentView('home')}
                    className="h-11 w-11 rounded-full bg-white/5 hover:bg-white/10 text-white transition-colors flex items-center justify-center flex-shrink-0"
                >
                    <FiArrowLeft size={24} />
                </button>
                <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight min-w-0 break-words">{title}</h1>
            </div>

            {loading ? (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                    {Array(10).fill(0).map((_, i) => (
                        <div key={i} className="aspect-square bg-[#181818] rounded-2xl animate-pulse" />
                    ))}
                </div>
            ) : error ? (
                <div className="flex flex-col items-center justify-center py-20 text-center text-gray-400">
                    <div className="w-16 h-16 rounded-2xl bg-white/5 flex items-center justify-center border border-white/10 mb-4">
                        <FiTrendingUp className="text-3xl text-white/60" />
                    </div>
                    <h2 className="text-xl font-bold text-white mb-2">Section unavailable</h2>
                    <p className="text-sm max-w-md mb-5">{error}</p>
                    <button
                        type="button"
                        onClick={fetchData}
                        className="min-h-11 px-5 rounded-full bg-white text-black text-sm font-black hover:scale-105 active:scale-95 transition-transform"
                    >
                        Retry
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                    {items.length > 0 ? items.map((item, index) => (
                        <button
                            type="button"
                            key={`${item.id}-${index}`}
                            aria-label={`Play ${item.title || 'track'}`}
                            onClick={() => handlePlay(item)}
                            className="group cursor-pointer relative hover-spring animate-enter text-left"
                            style={{ animationDelay: `${index * 30}ms`, animationFillMode: 'both' }}
                        >
                            <div className="aspect-square relative mb-4 rounded-2xl overflow-hidden glass-panel border-white/10 shadow-lg group-hover:scale-[1.03] transition-transform duration-500">
                                <img
                                    src={item.thumbnail || item.thumbnails?.[0]?.url}
                                    alt={item.title}
                                    className="w-full h-full object-cover"
                                    loading="lazy"
                                />
                                <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
                                    <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-lg transform scale-50 group-hover:scale-100 transition-all duration-300">
                                        <FiPlay className="fill-current text-xl ml-1" />
                                    </div>
                                </div>
                            </div>
                            <div className="px-1">
                                <h3 className="font-bold truncate text-white text-base mb-1 group-hover:underline underline-offset-4 transition-all">
                                    {item.title}
                                </h3>
                                <p className="text-xs font-medium text-gray-400 truncate uppercase tracking-wider">
                                    {item.artist || item.author?.name}
                                </p>
                            </div>
                        </button>
                    )) : (
                        <div className="col-span-full flex flex-col items-center justify-center py-20 text-center text-gray-500">
                            <FiMusic className="text-5xl mb-4 text-white/20" />
                            <h2 className="text-xl font-bold text-white mb-2">No items found</h2>
                            <p className="text-sm">This section does not have playable tracks yet.</p>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default SectionView;
