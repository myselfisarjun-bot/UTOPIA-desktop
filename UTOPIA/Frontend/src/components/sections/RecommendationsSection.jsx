import React from 'react';
import useInnertubeData from '../../hooks/useInnertubeData';
import useStore from '../../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const RecommendationsSection = () => {
    const { playTrack, recentlyPlayed, setCurrentView } = useStore(useShallow(state => ({
        playTrack: state.playTrack,
        recentlyPlayed: state.recentlyPlayed,
        setCurrentView: state.setCurrentView,
    })));
    const [personalRecs, setPersonalRecs] = React.useState([]);
    const [engineLoading, setEngineLoading] = React.useState(true);

    // Usually 'explore' gives Mixes or Moods as fallback
    const { data: fallbackData, loading: fallbackLoading } = useInnertubeData('explore', { limit: 12, noCancelPrevious: true });

    React.useEffect(() => {
        let isActive = true;

        const fetchPersonalRecs = async () => {
            try {
                const { getSmartMixRecommendations, songProfiles, explorationPool } = await import('../../recommendation/engine');
                if (!isActive) return;

                const result = getSmartMixRecommendations(6);

                if (result.ids && result.ids.length > 0) {
                    const tracks = result.ids.flatMap(id => {
                        const profile = songProfiles.get(id) || explorationPool.get(id)?.profile;
                        if (!profile) return [];
                        return [{
                            id: profile.songId,
                            title: profile.title,
                            artist: profile.artist,
                            thumbnail: profile.thumbnail,
                            thumbnailHigh: profile.thumbnailHigh,
                            duration: profile.duration || 0,
                        }];
                    });
                    if (isActive) {
                        setPersonalRecs(tracks);
                    }
                }
            } catch (err) {
                if (isActive) {
                    console.error("Failed to fetch personal recs:", err);
                }
            } finally {
                if (isActive) {
                    setEngineLoading(false);
                }
            }
        };

        fetchPersonalRecs();
        return () => {
            isActive = false;
        };
    }, [recentlyPlayed?.length]);

    const displayData = personalRecs.length > 0 ? personalRecs : (fallbackData || []);
    const isLoading = personalRecs.length > 0 ? false : (engineLoading || fallbackLoading);

    const handlePlay = (item) => {
        playTrack({
            id: item.id || item.videoId,
            title: item.title,
            artist: item.artist || item.subtitle || item.author?.name,
            thumbnail: item.thumbnail || item.thumbnailHigh || item.thumbnails?.[0]?.url,
            duration: item.duration || 0,
        });
    };

    return (
        <section className="mb-12">
            <div className="flex items-center justify-between mb-4">
                <h2 className="text-2xl font-bold text-white">Mixed for you</h2>
                <button
                    type="button"
                    aria-label="See all mixed recommendations"
                    onClick={() => setCurrentView('section/mixed')}
                    className="min-h-11 px-3 rounded-full text-sm font-medium text-gray-400 hover:text-white hover:bg-white/10 uppercase tracking-wider transition-colors"
                >
                    See all
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {isLoading ? (
                    <div className="h-64 bg-[#181818] animate-pulse rounded col-span-1"></div>
                ) : displayData.length === 0 ? (
                    <div className="col-span-full rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-6 text-sm text-gray-400">
                        Mixes will appear after recommendations finish syncing.
                    </div>
                ) : (
                    displayData.slice(0, 6).map((item, i) => (
                        <button
                            type="button"
                            key={item.id || i}
                            aria-label={`Play ${item.title || "Daily Mix " + (i + 1)}`}
                            onClick={() => handlePlay(item)}
                            className="h-[280px] relative rounded-2xl overflow-hidden group cursor-pointer transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) hover:scale-[1.03] hover:shadow-[0_20px_40px_rgba(0,0,0,0.4)] text-left"
                        >
                            <div className="absolute inset-0 bg-[#181818] z-0"></div>
                            {/* If item has thumbnails, set as BG */}
                            {(item.thumbnail || item.thumbnailHigh || item.thumbnails?.[0]?.url) && (
                                <div className="absolute inset-0 z-0 opacity-50">
                                    <img
                                        src={item.thumbnailHigh || item.thumbnail || item.thumbnails[0].url}
                                        className="w-full h-full object-cover blur-sm scale-110"
                                        alt=""
                                    />
                                </div>
                            )}

                            <div className="relative z-10 p-6 flex flex-col h-full justify-between">
                                <div className="min-w-0">
                                    <span className="text-xs font-bold uppercase tracking-widest text-white/60 mb-2 block">Mix</span>
                                    <h3
                                        className="text-lg font-bold text-white leading-tight truncate pr-2"
                                        title={item.title || "Daily Mix " + (i + 1)}
                                    >
                                        {item.title || "Daily Mix " + (i + 1)}
                                    </h3>
                                </div>

                                <div className="flex items-center justify-between gap-3">
                                    <p
                                        className="text-sm text-gray-300 line-clamp-2 flex-1"
                                        title={item.artist || item.subtitle || "Creating a mix based on your recent listening history."}
                                    >
                                        {item.artist || item.subtitle || "Creating a mix based on your recent listening history."}
                                    </p>
                                    <span
                                        aria-hidden="true"
                                        className="flex-shrink-0 w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-lg hover:bg-gray-200 transition-colors"
                                    >
                                        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                                            <path d="M8 5V19L19 12L8 5Z" fill="black" />
                                        </svg>
                                    </span>
                                </div>
                            </div>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
};

export default RecommendationsSection;
