import { FiX, FiClock, FiPlay, FiTrash2, FiPlus, FiMusic, FiArrowUp, FiArrowDown } from 'react-icons/fi';
import TrashButton from './TrashButton';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { useEffect } from 'react';

const getTrackArtworkUrl = (track) => (
  typeof track?.thumbnail === 'string' && track.thumbnail.trim()
    ? track.thumbnail
    : ''
);

const Queue = ({ embedded = false }) => {
  const {
    showQueue,
    queue,
    currentIndex,
    removeFromQueue,
    moveQueueItem,
    setQueue,
    setCurrentTrack,
    setIsPlaying,
    playTrack: playStoreTrack,
    currentTrack,
    recommendations,
    setRecommendations,
    addToQueue,
    localTracks,
    favorites,
    recentlyPlayed,
    searchResults,
    setShowQueue,
    setCurrentView
  } = useStore(useShallow(state => ({
    showQueue: state.showQueue,
    queue: state.queue,
    currentIndex: state.currentIndex,
    removeFromQueue: state.removeFromQueue,
    moveQueueItem: state.moveQueueItem,
    setQueue: state.setQueue,
    setCurrentTrack: state.setCurrentTrack,
    setIsPlaying: state.setIsPlaying,
    playTrack: state.playTrack,
    currentTrack: state.currentTrack,
    recommendations: state.recommendations,
    setRecommendations: state.setRecommendations,
    addToQueue: state.addToQueue,
    localTracks: state.localTracks,
    favorites: state.favorites,
    recentlyPlayed: state.recentlyPlayed,
    searchResults: state.searchResults,
    setShowQueue: state.setShowQueue,
    setCurrentView: state.setCurrentView,
  })));

  const hasNextUp = queue.some((_, index) => index > currentIndex);
  const currentTrackArtworkUrl = getTrackArtworkUrl(currentTrack);

  const playTrack = (track, index) => {
    setQueue(queue, index);
    playStoreTrack(track);
  };

  const clearNextUp = () => {
    const activeTrack = currentTrack || queue[currentIndex];
    if (activeTrack) {
      setQueue([activeTrack], 0);
      return;
    }

    setQueue([], -1);
  };

  const removeCurrentTrack = () => {
    if (!currentTrack) return;

    if (currentIndex >= 0 && queue[currentIndex]?.id === currentTrack.id) {
      removeFromQueue(currentIndex);
      return;
    }

    setCurrentTrack(null);
    setIsPlaying(false);
    setQueue([], -1);
  };

  useEffect(() => {
    if (!currentTrack || !showQueue) {
      setRecommendations([]);
      return undefined;
    }

    let isActive = true;

    const loadQueueRecommendations = async () => {
      try {
        const { getSimilarSongs } = await import('../recommendation/engine.js');
        const similarIds = getSimilarSongs(currentTrack.id, 5);
        const allTracks = [
          ...localTracks,
          ...favorites,
          ...recentlyPlayed,
          ...(searchResults || [])
        ];

        const recs = similarIds.flatMap(item => {
          const track = allTracks.find(t => t.id === item.songId);
          return track ? [track] : [];
        });

        if (isActive) {
          setRecommendations(recs);
        }
      } catch (error) {
        if (isActive) {
          setRecommendations([]);
        }
        console.warn('[Queue] Failed to load recommendations:', error?.message || error);
      }
    };

    loadQueueRecommendations();

    return () => {
      isActive = false;
    };
  }, [currentTrack, showQueue, localTracks, favorites, recentlyPlayed, searchResults, setRecommendations]);

  if (!showQueue && !embedded) return null;

  return (
    <div className={`${embedded ? 'w-full h-full min-h-full bg-transparent' : 'w-[380px] bg-[#121212] rounded-lg'} flex flex-col z-40 overflow-hidden flex-shrink-0`}>

      {/* Header */}
      <div className="px-6 py-5 flex items-center justify-between bg-[#121212]">
        <h2 className="text-[17px] font-bold text-white tracking-wide">Queue</h2>
        {embedded && (
          <button
            type="button"
            onClick={() => {
              setShowQueue(false);
              setCurrentView('home');
            }}
            className="h-11 w-11 rounded-full bg-white/5 text-white/70 hover:bg-white/10 hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
            aria-label="Close queue"
          >
            <FiX className="mx-auto" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto hover-scrollbar px-2 pb-4">

        {/* Now Playing Section */}
        <div className="mb-8 px-4">
          <h3 className="text-[#a7a7a7] text-[15px] font-bold mb-3">Now Playing</h3>
          {currentTrack ? (
            <div className="group p-3 rounded-lg bg-white/5 hover:bg-white/10 transition-colors cursor-default border border-transparent hover:border-white/5">
              <div className="flex items-center gap-4">
                <div className="relative w-12 h-12 flex-shrink-0 rounded overflow-hidden shadow-lg">
                  {currentTrackArtworkUrl ? (
                    <img
                      src={currentTrackArtworkUrl}
                      className="w-full h-full object-cover"
                      alt={currentTrack.title}
                    />
                  ) : (
                    <div
                      className="w-full h-full flex items-center justify-center bg-[#282828] text-[#a7a7a7]"
                      aria-label={`${currentTrack.title} artwork unavailable`}
                    >
                      <FiMusic aria-hidden="true" />
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                    <div className="w-4 h-4 flex gap-0.5 items-end justify-center">
                      <div className="w-1 bg-white h-full animate-[music-bar-1_0.6s_ease-in-out_infinite]" />
                      <div className="w-1 bg-white h-2/3 animate-[music-bar-2_0.6s_ease-in-out_infinite]" />
                      <div className="w-1 bg-white h-full animate-[music-bar-3_0.6s_ease-in-out_infinite]" />
                    </div>
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[15px] font-bold text-white truncate mb-1">
                    {currentTrack.title}
                  </div>
                  <div className="text-sm text-[#b3b3b3] truncate group-hover:text-white transition-colors">
                    {currentTrack.artist}
                  </div>
                </div>
                <TrashButton
                  ariaLabel={`Remove ${currentTrack.title} from queue`}
                  onClick={removeCurrentTrack}
                  className="text-[#a7a7a7] hover:text-white hover:scale-110 p-2"
                />
              </div>
            </div>
          ) : (
            <div className="text-[#a7a7a7] text-sm italic">Nothing playing</div>
          )}
        </div>

        {/* Queue List - Next Up */}
        <div className="px-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[#a7a7a7] text-sm font-bold">Next Up</h3>
            {hasNextUp && (
              <button
                type="button"
                onClick={clearNextUp}
                className="min-h-11 px-3 rounded-full text-xs font-bold text-[#b3b3b3] hover:text-white hover:underline transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
              >
                Clear
              </button>
            )}
          </div>

          <div className="space-y-1">
            {!hasNextUp ? (
              <div className="py-8 text-center text-[#a7a7a7] text-sm font-medium">
                <p>No songs up next</p>
                <p className="text-xs font-normal mt-1 opacity-70">Add songs by right-clicking them</p>
              </div>
            ) : (
              queue.map((track, index) => {
                // Only show tracks AFTER the current index
                if (index <= currentIndex) return null;

                return (
                  <div
                    key={`${track.id}-${index}`}
                    className="group relative flex items-center gap-3 p-2 rounded-md hover:bg-[#2a2a2a] transition-colors cursor-default"
                    onDoubleClick={() => playTrack(track, index)}
                  >
                    {/* Play Hover State */}
                    <div className="relative w-11 h-11 flex-shrink-0 rounded overflow-hidden bg-[#282828]">
                      {track.thumbnail ? (
                        <img src={track.thumbnail} className="w-full h-full object-cover opacity-80 group-hover:opacity-40 transition-opacity" alt="" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center"><FiMusic className="text-[#a7a7a7]" /></div>
                      )}
                      <button
                        type="button"
                        aria-label={`Play ${track.title} from artwork`}
                        onClick={(e) => { e.stopPropagation(); playTrack(track, index); }}
                        className="absolute inset-0 flex items-center justify-center opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
                      >
                        <FiPlay className="text-white fill-white text-lg" />
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-center">
                      <button
                        type="button"
                        aria-label={`Play ${track.title}`}
                        className="min-h-11 w-full rounded-md text-left text-sm font-medium text-white truncate mb-0.5 group-hover:underline cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                        onClick={(e) => { e.stopPropagation(); playTrack(track, index); }}
                      >
                        {track.title}
                      </button>
                      <p className="text-xs font-medium text-[#b3b3b3] tabular-nums group-hover:text-white transition-colors cursor-pointer">
                        {track.artist}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        aria-label={`Move ${track.title} up in queue`}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveQueueItem(index, index - 1);
                        }}
                        disabled={index <= currentIndex + 1}
                        className="min-h-12 min-w-12 inline-flex items-center justify-center rounded-full text-[#a7a7a7] hover:text-white hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#a7a7a7] disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                      >
                        <FiArrowUp aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${track.title} down in queue`}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveQueueItem(index, index + 1);
                        }}
                        disabled={index >= queue.length - 1}
                        className="min-h-12 min-w-12 inline-flex items-center justify-center rounded-full text-[#a7a7a7] hover:text-white hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#a7a7a7] disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                      >
                        <FiArrowDown aria-hidden="true" />
                      </button>
                      <TrashButton
                        ariaLabel={`Remove ${track.title} from queue`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFromQueue(index);
                        }}
                        className="text-[#a7a7a7] hover:text-white hover:scale-110 p-2"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Recommendations */}
        {recommendations.length > 0 && (
          <div className="mt-8 px-4">
            <div className="mb-4">
              <h3 className="text-white text-base font-bold">Recommended</h3>
              <p className="text-[#a7a7a7] text-xs mt-0.5">Based on what's in this queue</p>
            </div>

            <div className="space-y-1">
              {recommendations.map((track, i) => {
                const recommendationArtworkUrl = getTrackArtworkUrl(track);

                return (
                  <div
                    key={`rec-${track.id}-${i}`}
                    className="group flex items-center gap-3 p-2 rounded-md hover:bg-[#2a2a2a] transition-colors cursor-default"
                  >
                    <div className="relative w-11 h-11 flex-shrink-0 rounded overflow-hidden bg-[#282828] group/cover">
                      {recommendationArtworkUrl ? (
                        <img src={recommendationArtworkUrl} className="w-full h-full object-cover" alt="" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#a7a7a7]" aria-hidden="true">
                          <FiMusic />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover/cover:opacity-100 focus-within:opacity-100 md:group-focus-within/cover:opacity-100 transition-opacity flex items-center justify-center">
                        <FiPlay className="text-white fill-white" />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white truncate mb-0.5">
                        {track.title}
                      </div>
                      <div className="text-xs text-[#b3b3b3] truncate">
                        {track.artist}
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-label={`Add ${track.title} to queue`}
                      onClick={() => addToQueue(track)}
                      className="w-11 h-11 flex items-center justify-center rounded-full border border-[#727272] text-white hover:border-white hover:scale-105 transition-all opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]"
                      title="Add to queue"
                    >
                      <FiPlus size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}


      </div>
    </div>
  );
};

export default Queue;
