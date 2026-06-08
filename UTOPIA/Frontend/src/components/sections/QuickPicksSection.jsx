import React, { useMemo } from 'react';
import { FiPlay } from 'react-icons/fi';
import useInnertubeData from '../../hooks/useInnertubeData';
import SkeletonCard from '../cards/SkeletonCard';
import useStore from '../../store/useStore';

const QuickPicksSection = () => {
    // Note: 'history' endpoint in new hook returns [] for now, but safe to keep
    const { data, loading, error } = useInnertubeData('history', { limit: 6 });
    const playTrack = useStore(state => state.playTrack);

    const greeting = useMemo(() => {
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 12) return 'Good morning';
        if (hour >= 12 && hour < 18) return 'Good afternoon';
        if (hour >= 18 && hour < 22) return 'Good evening';
        return 'Up late?';
    }, []);

    const handlePlay = (item) => {
        // Ensure strictly minimal track object
        playTrack({
            id: item.id || item.videoId,
            title: item.title,
            artist: item.artist || item.author?.name,
            thumbnail: item.thumbnail || item.thumbnails?.[0]?.url,
            duration: item.duration // optional
        });
    };

    return (
        <section className="mb-12">
            <h1 className="text-4xl font-bold text-white mb-6 tracking-tight">{greeting}</h1>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-6">
                {loading ? (
                    Array(6).fill(0).map((_, i) => <SkeletonCard key={i} />)
                ) : error ? (
                    <div className="col-span-full text-red-500">Failed to load quick picks</div>
                ) : !data || data.length === 0 ? (
                    <div className="col-span-full rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-6 text-sm text-gray-400">
                        Your quick picks will appear after you play a few tracks.
                    </div>
                ) : (
                    data?.map((item, index) => (
                        <button
                            type="button"
                            key={item.id || index}
                            aria-label={`Play ${item.title || 'track'}`}
                            onClick={() => handlePlay(item)}
                            className="group relative bg-[#181818] p-4 rounded-lg hover:bg-[#282828] transition-all duration-300 ease-in-out cursor-pointer hover:shadow-xl hover:scale-105 text-left"
                        >
                            {/* Aspect Ratio Box */}
                            <div className="relative aspect-square mb-4 shadow-lg rounded-md overflow-hidden">
                                <img
                                    src={item.thumbnail || item.thumbnails?.[0]?.url || 'https://via.placeholder.com/150'}
                                    className="w-full h-full object-cover"
                                    alt={item.title || 'Track'}
                                    loading="lazy"
                                />

                                {/* Hover Play Button */}
                                <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity duration-300">
                                    <span
                                        aria-hidden="true"
                                        className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-lg transform translate-y-2 group-hover:translate-y-0 transition-transform duration-300 hover:scale-105 hover:bg-gray-200"
                                    >
                                        <FiPlay size={24} className="text-black ml-1" />
                                    </span>
                                </div>
                            </div>

                            <h3 className="text-white font-bold text-sm truncate mb-1" title={item.title || 'Unknown Title'}>
                                {item.title || 'Unknown Title'}
                            </h3>
                            <p className="text-gray-400 text-xs truncate" title={item.artist || item.author?.name || 'Unknown Artist'}>
                                {item.artist || item.author?.name || 'Unknown Artist'}
                            </p>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
};

export default QuickPicksSection;
