import React from 'react';
import useInnertubeData from '../../hooks/useInnertubeData';
import SkeletonCard from '../cards/SkeletonCard';
import useStore from '../../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const RecentlyPlayedSection = () => {
    // Note: 'history' currently returns empty array in fallback mode, but logic holds
    const { data, loading } = useInnertubeData('history', { limit: 12 });
    const { playTrack, setCurrentView } = useStore(useShallow(state => ({
        playTrack: state.playTrack,
        setCurrentView: state.setCurrentView,
    })));

    if (!loading && (!data || data.length === 0)) {
        return null; // Hide section if no history
    }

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
        <section className="mb-12">
            <div className="flex items-center justify-between mb-4">
                <h2 className="text-2xl font-bold text-white">Recently Played</h2>
                <button
                    type="button"
                    aria-label="See all recently played tracks"
                    onClick={() => setCurrentView('recent')}
                    className="min-h-11 px-3 rounded-full text-sm font-medium text-gray-400 hover:text-white hover:bg-white/10 uppercase tracking-wider transition-colors"
                >
                    See all
                </button>
            </div>

            <div className="flex overflow-x-auto gap-5 pb-4 hover-scrollbar snap-x">
                {loading ? (
                    Array(5).fill(0).map((_, i) => (
                        <div key={i} className="flex-shrink-0 w-[180px]">
                            <SkeletonCard />
                        </div>
                    ))
                ) : (
                    data?.map((item) => (
                        <button
                            type="button"
                            key={item.id || item.videoId || item.title}
                            aria-label={`Play ${item.title || 'track'}`}
                            onClick={() => handlePlay(item)}
                            className="flex-shrink-0 w-[180px] p-4 rounded-xl transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) hover:bg-white/5 cursor-pointer snap-start border border-transparent hover:border-white/10 hover:-translate-y-1 group text-left"
                        >
                            <div className="relative w-full aspect-square mb-4 shadow-lg rounded-lg overflow-hidden transition-transform duration-[400ms] group-hover:scale-105">
                                <img
                                    src={item.thumbnail || item.thumbnails?.[0]?.url || 'https://via.placeholder.com/150'}
                                    alt={item.title}
                                    className="w-full h-full object-cover"
                                    loading="lazy"
                                />
                            </div>
                            <h3 className="font-bold text-white text-sm truncate" title={item.title || 'Title'}>{item.title || 'Title'}</h3>
                            <p className="text-gray-400 text-xs mt-1 truncate" title={item.artist || 'Artist'}>{item.artist || 'Artist'}</p>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
};

export default RecentlyPlayedSection;
