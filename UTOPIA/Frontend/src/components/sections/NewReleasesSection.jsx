import React, { useCallback, useEffect, useState } from 'react';
import { getNewReleases, getTrendingVideos } from '../../utils/api';
import { FiTrendingUp } from 'react-icons/fi';
import useStore from '../../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const NewReleasesSection = () => {
    const [releases, setReleases] = useState([]);
    const [trending, setTrending] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const { playTrack, setCurrentView } = useStore(useShallow(state => ({
        playTrack: state.playTrack,
        setCurrentView: state.setCurrentView,
    })));

    const fetchData = useCallback(async (isActive = () => true) => {
        setLoading(true);
        setError('');

        try {
            const [newReleases, trendingRes] = await Promise.allSettled([
                getNewReleases(),
                getTrendingVideos()
            ]);

            if (!isActive()) return;

            const nextReleases = newReleases.status === 'fulfilled' && Array.isArray(newReleases.value)
                ? newReleases.value.slice(0, 5)
                : [];
            const nextTrending = trendingRes.status === 'fulfilled' && Array.isArray(trendingRes.value)
                ? trendingRes.value.slice(0, 10)
                : [];

            setReleases(nextReleases);
            setTrending(nextTrending);

            const failedSources = [newReleases, trendingRes].filter((result) => result.status === 'rejected');
            if (failedSources.length > 0) {
                console.warn('[NewReleasesSection] Some sources failed:', failedSources.map((result) => result.reason?.message || result.reason));
            }

            if (nextReleases.length === 0 && nextTrending.length === 0) {
                setError('New music shelves are unavailable right now.');
            }
        } catch (err) {
            if (isActive()) {
                console.error("NewReleases fetch failed:", err);
                setReleases([]);
                setTrending([]);
                setError('New music shelves are unavailable right now.');
            }
        } finally {
            if (isActive()) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        let isActive = true;

        fetchData(() => isActive);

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

    if (loading) {
        return (
            <section className="mb-24 grid grid-cols-1 lg:grid-cols-2 gap-12" aria-label="Loading new music shelves">
                {[0, 1].map((column) => (
                    <div key={column}>
                        <div className="mb-6 h-8 w-44 rounded bg-white/5 animate-pulse" />
                        <div className="space-y-3">
                            {Array.from({ length: column === 0 ? 5 : 7 }).map((_, index) => (
                                <div key={index} className="flex items-center gap-4 rounded-lg p-2 animate-pulse">
                                    <div className="h-12 w-12 rounded bg-white/5" />
                                    <div className="min-w-0 flex-1 space-y-2">
                                        <div className="h-4 w-3/4 rounded bg-white/5" />
                                        <div className="h-3 w-1/2 rounded bg-white/5" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ))}
            </section>
        );
    }

    if (error && releases.length === 0 && trending.length === 0) {
        return (
            <section className="mb-24 rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
                <h2 className="mb-2 text-xl font-bold text-white">New music unavailable</h2>
                <p className="mb-5 text-sm text-gray-400">{error}</p>
                <button
                    type="button"
                    onClick={() => fetchData()}
                    className="min-h-11 rounded-full bg-white px-5 text-sm font-black text-black transition-transform hover:scale-105 active:scale-95"
                >
                    Retry
                </button>
            </section>
        );
    }

    if (releases.length === 0 && trending.length === 0) return null;

    return (
        <section className="mb-24 grid grid-cols-1 lg:grid-cols-2 gap-12">
            {/* 1. New Releases */}
            <div>
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-2xl font-bold text-white">New Releases</h2>
                    <button
                        type="button"
                        aria-label="See all new releases"
                        onClick={() => setCurrentView('section/new-releases')}
                        className="min-h-11 px-3 rounded-full text-sm font-medium text-gray-400 hover:text-white hover:bg-white/10 uppercase tracking-wider transition-colors"
                    >
                        See all
                    </button>
                </div>
                <div className="space-y-2">
                    {releases.length > 0 ? releases.map((item) => (
                        <button
                            type="button"
                            key={item.id || item.videoId || item.title}
                            aria-label={`Play ${item.title || 'new release'}`}
                            onClick={() => handlePlay(item)}
                            className="w-full flex items-center gap-4 p-2 rounded-lg transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) hover:bg-white/5 group cursor-pointer text-left"
                        >
                            <img
                                src={item.thumbnail || item.thumbnails?.[0]?.url || 'https://via.placeholder.com/60'}
                                className="w-[60px] h-[60px] rounded object-cover shadow transition-transform duration-[400ms] group-hover:scale-105"
                                alt="Art"
                            />
                            <div className="flex-1 min-w-0">
                                <h4 className="text-white font-bold truncate group-hover:underline" title={item.title || 'Unknown Title'}>
                                    {item.title || 'Unknown Title'}
                                </h4>
                                <p className="text-gray-400 text-sm truncate" title={item.artist || item.author?.name || 'Artist Name'}>
                                    {item.artist || item.author?.name || 'Artist Name'}
                                </p>
                            </div>
                        </button>
                    )) : <div className="text-gray-500">No new releases found</div>}
                </div>
            </div>

            {/* 2. Trending */}
            <div>
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                        Trending <FiTrendingUp className="text-white" />
                    </h2>
                    <button
                        type="button"
                        aria-label="See all trending tracks"
                        onClick={() => setCurrentView('section/trending')}
                        className="min-h-11 px-3 rounded-full text-sm font-medium text-gray-400 hover:text-white hover:bg-white/10 uppercase tracking-wider transition-colors"
                    >
                        See all
                    </button>
                </div>
                <div className="space-y-4">
                    {trending.length > 0 ? trending.map((item, i) => (
                        <button
                            type="button"
                            key={item.id || item.videoId || item.title}
                            aria-label={`Play ${item.title || 'trending track'}`}
                            onClick={() => handlePlay(item)}
                            className="w-full flex items-center gap-4 group cursor-pointer transition-all duration-[300ms] p-2 -mx-2 rounded-lg hover:bg-white/5 text-left"
                        >
                            <div className="w-6 text-xl font-medium font-['Outfit'] text-gray-500 text-center tabular-nums group-hover:text-white transition-colors">{i + 1}</div>
                            <img
                                src={item.thumbnail || item.thumbnails?.[0]?.url || 'https://via.placeholder.com/48'}
                                className="w-12 h-12 rounded object-cover transition-transform duration-[400ms] group-hover:scale-105"
                                alt="Art"
                            />
                            <div className="flex-1 min-w-0 border-b border-white/10 pb-4 group-last:border-0">
                                <div className="flex justify-between items-center">
                                    <div className="flex-1 min-w-0 pr-4">
                                        <div
                                            className="text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] group-hover:text-white transition-colors truncate"
                                            title={item.title || 'Trending Track'}
                                        >
                                            {item.title || 'Trending Track'}
                                        </div>
                                        <p className="text-xs text-gray-400 truncate" title={item.artist || item.author?.name || 'Artist'}>
                                            {item.artist || item.author?.name || 'Artist'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </button>
                    )) : <div className="text-gray-500">No trending data</div>}
                </div>
            </div>
        </section>
    );
};

export default NewReleasesSection;
