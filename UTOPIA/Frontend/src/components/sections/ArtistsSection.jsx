import React, { useEffect, useSyncExternalStore } from 'react';
import { searchChannels, searchVideos } from '../../utils/api';
import useStore from '../../store/useStore';
import { FiUser } from 'react-icons/fi';
import { createAsyncSectionResource } from '../../utils/asyncSectionResource';

const ARTIST_SKELETON_KEYS = ['artist-skeleton-1', 'artist-skeleton-2', 'artist-skeleton-3', 'artist-skeleton-4', 'artist-skeleton-5', 'artist-skeleton-6'];

const artistsResource = createAsyncSectionResource({
    errorMessage: 'Artists are unavailable right now.',
    load: async () => {
        let results = await searchChannels('top music artists', 20);

        if (!results || results.length === 0) {
            const videoResults = await searchVideos('top billboard artists', 40, { noCancelPrevious: true });
            const unique = new Map();
            videoResults.forEach(video => {
                const name = video.artist || video.author?.name;
                if (name && !unique.has(name)) {
                    unique.set(name, {
                        id: video.channelId || video.author?.id || `artist-${name}`,
                        title: name,
                        thumbnail: video.author?.bestAvatar?.url || video.author?.avatars?.[0]?.url || video.thumbnail,
                        isVideoFallback: true
                    });
                }
            });
            results = Array.from(unique.values()).slice(0, 15);
        }

        return Array.isArray(results) ? results : [];
    },
});

const ArtistsSection = () => {
    const performSearch = useStore(state => state.performSearch);
    const snapshot = useSyncExternalStore(
        artistsResource.subscribe,
        artistsResource.getSnapshot,
        artistsResource.getSnapshot
    );

    useEffect(() => {
        void artistsResource.load();
    }, []);

    const { status, data: artists, error } = snapshot;

    if (status === 'idle' || status === 'loading') {
        return (
            <section className="mb-12" aria-label="Loading artists">
                <h2 className="text-2xl font-bold text-white mb-6">Artists</h2>
                <div className="flex gap-8 overflow-hidden pb-6">
                    {ARTIST_SKELETON_KEYS.map((key) => (
                        <div key={key} className="flex w-[120px] flex-shrink-0 flex-col items-center gap-3 animate-pulse">
                            <div className="h-28 w-28 rounded-full bg-white/5" />
                            <div className="h-4 w-20 rounded bg-white/5" />
                        </div>
                    ))}
                </div>
            </section>
        );
    }

    if (status === 'error') {
        return (
            <section className="mb-12 rounded-lg border border-white/10 bg-white/[0.03] p-6">
                <h2 className="mb-2 text-xl font-bold text-white">Artists unavailable</h2>
                <p className="text-sm text-gray-400">{error}</p>
            </section>
        );
    }

    if (artists.length === 0) {
        return (
            <section className="mb-12 rounded-lg border border-white/10 bg-white/[0.03] p-6">
                <h2 className="mb-2 text-xl font-bold text-white">Artists</h2>
                <p className="text-sm text-gray-400">Artists will appear when the catalog returns matches.</p>
            </section>
        );
    }

    return (
        <section className="mb-12">
            <h2 className="text-2xl font-bold text-white mb-6">Artists</h2>

            <div className="relative group">
                {/* Horizontal Scroll Container */}
                <div className="flex gap-8 overflow-x-auto pb-6 scrollbar-hide snap-x">
                    {artists.map((artist) => {
                        const artistName = artist.title || artist.name || "Unknown";
                        const artistKey = artist.id || artist.channelId || `${artistName}-${artist.thumbnail || artist.thumbnails?.[0]?.url || 'artist'}`;

                        return (
                            <button
                                type="button"
                                key={artistKey}
                                onClick={() => performSearch(artistName)}
                                className="flex w-[120px] flex-shrink-0 flex-col items-center gap-3 cursor-pointer group/artist snap-start rounded-lg bg-transparent p-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-4 focus-visible:ring-offset-black"
                                aria-label={`Search for ${artistName}`}
                            >
                                {/* Circular Image with Hover Effect */}
                                <div className="w-28 h-28 rounded-full overflow-hidden border-2 border-transparent group-hover/artist:border-white transition-all duration-300 shadow-lg group-hover/artist:shadow-[0_0_20px_rgba(255,255,255,0.3)] bg-[#1a1a1a]">
                                    {artist.thumbnails?.[0]?.url || artist.thumbnail ? (
                                        <img
                                            src={artist.thumbnails?.[1]?.url || artist.thumbnails?.[0]?.url || artist.thumbnail}
                                            alt={artistName}
                                            className="w-full h-full object-cover group-hover/artist:scale-110 transition-transform duration-500"
                                            loading="lazy"
                                        />
                                    ) : (
                                        <div className="w-full h-full flex items-center justify-center text-white/20">
                                            <FiUser size={40} />
                                        </div>
                                    )}
                                </div>

                                {/* Artist Name */}
                                <h3 className="text-white font-bold text-center text-sm truncate w-full group-hover/artist:text-white group-hover/artist:underline underline-offset-4 transition-all">
                                    {artistName}
                                </h3>
                            </button>
                        );
                    })}
                </div>

                {/* Scroll Fade Effects */}
                <div className="absolute top-0 right-0 bottom-6 w-24 bg-gradient-to-l from-black pointer-events-none opacity-50" />
            </div>
        </section>
    );
};

export default ArtistsSection;
