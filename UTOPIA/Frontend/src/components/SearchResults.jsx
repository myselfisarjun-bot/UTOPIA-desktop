import { FiPlay, FiPlus, FiHeart, FiMusic, FiThumbsDown, FiSearch } from 'react-icons/fi';
import { FaHeart, FaThumbsDown } from 'react-icons/fa';
import { useState, useEffect, useRef } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { getVideoDetails, prefetchStreamUrls } from '../utils/api';
import PlaylistSelector from './PlaylistSelector';
import SongMenu from './SongMenu';
import MediaList from './MediaList';
import { createSearchResultsPrefetchPlan } from './searchResultsPrefetch';

// Cache for fetched durations to avoid refetching
const durationCache = new Map();
const MAX_DURATION_PREFETCH_COUNT = 25;

const formatDuration = (seconds, isLive, title = '') => {
  if (isLive || ((!seconds || seconds === 0) && (title || '').toLowerCase().includes('live'))) {
    return ' <span class="bg-red-600 px-1 text-[8px] text-white font-bold ml-1 rounded">LIVE</span>';
  }
  if (!seconds || seconds === 0) return '--:--';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
};

const SearchResults = () => {
  const {
    searchResults,
    searchResultPlaylists,
    setQueue,
    playTrack: playTrackFromStore,
    addToQueue,
    toggleFavorite,
    isFavorite,
    currentTrack,
    setCurrentView,
    toggleFavoritePlaylist = () => { }, // Fallback if not in store
    isFavoritePlaylist = () => false,  // Fallback if not in store
    dislikeTrack,
    undislikeTrack,
    isDisliked,
    settings,
    isSearching,
    searchQuery,
    searchError,
    performSearch,
  } = useStore(useShallow(state => ({
    searchResults: state.searchResults,
    searchResultPlaylists: state.searchResultPlaylists,
    setQueue: state.setQueue,
    playTrack: state.playTrack,
    addToQueue: state.addToQueue,
    toggleFavorite: state.toggleFavorite,
    isFavorite: state.isFavorite,
    currentTrack: state.currentTrack,
    setCurrentView: state.setCurrentView,
    toggleFavoritePlaylist: state.toggleFavoritePlaylist,
    isFavoritePlaylist: state.isFavoritePlaylist,
    dislikeTrack: state.dislikeTrack,
    undislikeTrack: state.undislikeTrack,
    isDisliked: state.isDisliked,
    settings: state.settings,
    isSearching: state.isSearching,
    searchQuery: state.searchQuery,
    searchError: state.searchError,
    performSearch: state.performSearch,
  })));

  const [selectedTab, setSelectedTab] = useState({ query: '', tab: 'songs' });
  const [fetchedDurations, setFetchedDurations] = useState({});
  const [selectedTrackForPlaylist, setSelectedTrackForPlaylist] = useState(null);
  const fetchingRef = useRef(null); // Track videos currently being fetched
  const prefetchedRef = useRef(null); // Track already prefetched search queries

  if (fetchingRef.current === null) {
    fetchingRef.current = new Set();
  }

  if (prefetchedRef.current === null) {
    prefetchedRef.current = new Set();
  }

  const audioQuality = settings?.audioQuality;
  const activeTab = selectedTab.query === searchQuery ? selectedTab.tab : 'songs';

  // 🚀 Prefetch stream URLs for top search results (for instant first-click)
  useEffect(() => {
    const prefetchPlan = createSearchResultsPrefetchPlan(searchResults, { audioQuality });
    if (prefetchPlan.videoIds.length > 0) {
      // Create a key to avoid re-prefetching same results for the same quality
      const resultKey = prefetchPlan.dedupeKey;

      if (!prefetchedRef.current.has(resultKey)) {
        prefetchedRef.current.add(resultKey);
        prefetchStreamUrls(prefetchPlan.videoIds, prefetchPlan.quality).catch((error) => {
          console.warn('[SearchResults] Stream prefetch failed:', error?.message || error);
        });
      }
    }
  }, [audioQuality, searchResults]);


  // Background fetch durations for songs with missing duration
  useEffect(() => {
    if (!Array.isArray(searchResults)) return undefined;

    let isCancelled = false;

    const fetchMissingDurations = async () => {
      const songsNeedingDuration = searchResults.filter(
        (track) =>
          track.id &&
          track.id !== 'undefined' && // Skip literal "undefined" strings
          !track.isLive &&
          (!track.duration || track.duration === 0) &&
          !durationCache.has(track.id) &&
          !fetchingRef.current.has(track.id)
      ).slice(0, MAX_DURATION_PREFETCH_COUNT);

      if (songsNeedingDuration.length === 0) return;

      songsNeedingDuration.forEach(track => fetchingRef.current.add(track.id));

      const results = await Promise.all(songsNeedingDuration.map(async (track) => {
        try {
          const details = await getVideoDetails(track.id);
          if (details && details.duration > 0) {
            durationCache.set(track.id, details.duration);
            return { id: track.id, duration: details.duration };
          }
        } catch (error) {
          console.warn(`Could not fetch duration for ${track.id}:`, error.message);
        } finally {
          fetchingRef.current.delete(track.id);
        }
        return null;
      }));

      const newDurations = {};
      results.forEach(result => {
        if (result) {
          newDurations[result.id] = result.duration;
        }
      });

      if (!isCancelled && Object.keys(newDurations).length > 0) {
        setFetchedDurations(prev => ({ ...prev, ...newDurations }));
      }
    };

    fetchMissingDurations();

    return () => {
      isCancelled = true;
    };
  }, [searchResults]);

  // Defensive guard components as sub-renders to keep hooks at top level
  if (!Array.isArray(searchResults)) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 m-4 glass-panel border border-white/10 rounded-2xl">
        <div className="w-16 h-16 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mb-4 text-gray-400">
          <FiSearch size={32} />
        </div>
        <h3 className="text-lg font-bold text-white mb-2">
          Search results unavailable
        </h3>
        <p className="text-gray-400 text-center max-w-sm mb-4">
          There was an issue loading search results. Please try again.
        </p>
        <button
          type="button"
          onClick={() => setCurrentView('home')}
          className="px-6 py-2 rounded-full bg-white text-black font-bold text-sm tracking-wide hover:scale-105 transition-transform"
        >
          Go Home
        </button>
      </div>
    );
  }

  if (isSearching) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8">
        <div className="w-12 h-12 border-4 border-white/10 border-t-white rounded-full animate-spin mb-4"></div>
        <p className="text-gray-400 font-medium animate-pulse">Searching for "{searchQuery}"...</p>
      </div>
    );
  }

  const songsCount = searchResults.length;
  const playlistsCount = searchResultPlaylists?.length || 0;

  // Check if we have any results at all
  const hasResults = songsCount > 0 || playlistsCount > 0;

  if (searchError && !hasResults) {
    const isOfflineError = searchError.toLowerCase().includes('offline');

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mb-6">
          <FiSearch size={32} className="text-gray-400" />
        </div>
        <h3 className="text-xl font-bold text-white mb-2">
          {isOfflineError ? 'You are offline' : 'Search unavailable'}
        </h3>
        <p role="alert" className="text-gray-400 max-w-md mx-auto mb-6">
          {searchError}
        </p>
        <button
          type="button"
          onClick={() => performSearch(searchQuery)}
          disabled={!searchQuery?.trim()}
          className="min-h-11 px-5 rounded-full bg-white text-black text-sm font-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
        >
          Retry Search
        </button>
      </div>
    );
  }

  // Get duration for a track (checks cache first, then original)
  const getTrackDuration = (track) => {
    if (track.isLive) return track.duration;
    if (durationCache.has(track.id)) return durationCache.get(track.id);
    if (fetchedDurations[track.id]) return fetchedDurations[track.id];
    return track.duration;
  };

  const playTrack = (track, index) => {
    const duration = getTrackDuration(track);
    const trackWithDuration = { ...track, duration };
    setQueue([trackWithDuration]);
    useStore.setState({ currentIndex: 0 });
    playTrackFromStore(trackWithDuration);
  };

  const addTrackToQueue = (track) => {
    addToQueue(track);
  };

  const podcastsCount = 0;

  const tabs = [
    { id: 'songs', label: `Songs (${songsCount})` },
    { id: 'playlists', label: `Playlists (${playlistsCount})` },
  ];


  const tracksWithDuration = searchResults.map(track => ({
    ...track,
    duration: getTrackDuration(track)
  }));

  return (
    <div className="flex-1 flex flex-col h-full">
      <h1 className="sr-only">
        {searchQuery ? `Search results for ${searchQuery}` : 'Search results'}
      </h1>

      {/* Tab Navigation */}
      <div className="flex items-center gap-6 px-1 pb-4 border-b border-white/10 mb-6">
        {tabs.map((tab) => (
          <button
            type="button"
            aria-current={activeTab === tab.id ? 'page' : undefined}
            key={tab.id}
            onClick={() => setSelectedTab({ query: searchQuery, tab: tab.id })}
            className={`min-h-11 px-1 text-sm font-medium transition-all relative ${activeTab === tab.id
              ? 'text-white font-bold'
              : 'text-gray-400 hover:text-white'
              }`}
          >
            {tab.label}
            {activeTab === tab.id && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-full layout-id-underline" />
            )}
          </button>
        ))}
      </div>

      {/* Songs Tab Content */}
      {activeTab === 'songs' && (
        <div className="flex-1">
          <MediaList
            tracks={tracksWithDuration}
            onPlay={(track, index) => playTrack(track, index)}
            showIndex={false}
          />
          {selectedTrackForPlaylist && (
            <PlaylistSelector
              track={selectedTrackForPlaylist}
              onClose={() => setSelectedTrackForPlaylist(null)}
            />
          )}
        </div>
      )}

      {/* Playlists Tab Content */}
      {activeTab === 'playlists' && (
        <div className="flex-1">
          {searchResultPlaylists && searchResultPlaylists.length > 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
              {searchResultPlaylists.map((playlist, index) => (
                <button
                  type="button"
                  key={playlist.id || `playlist-${index}`}
                  aria-label={`Open playlist ${playlist.title || 'playlist'}`}
                  onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                  className="group cursor-pointer relative p-3 rounded-2xl transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) hover:bg-white/5 hover:-translate-y-1 text-left"
                >
                  <div className="aspect-square relative mb-4 rounded-xl overflow-hidden glass-panel border-white/5 bg-white/5 shadow-lg transition-all duration-[400ms]">
                    {playlist.thumbnail ? (
                      <img src={playlist.thumbnail} alt={playlist.title} className="w-full h-full object-cover transition-transform duration-[700ms] group-hover:scale-110" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-white/5">
                        <FiMusic className="text-5xl text-white/10" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-all duration-300 flex items-center justify-center backdrop-blur-[2px]">
                      <div className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-xl transform scale-50 group-hover:scale-100 transition-all duration-300">
                        <FiPlay size={24} className="ml-1" />
                      </div>
                    </div>
                  </div>
                  <div className="px-1">
                    <h3
                      className="text-base font-bold truncate text-white mb-1 group-hover:underline transition-colors"
                      title={playlist.title}
                    >
                      {playlist.title}
                    </h3>
                    <p className="text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tabular-nums">
                      {playlist.songIds?.length || playlist.itemCount || 'Mix'} tracks
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="border border-dashed border-white/10 rounded-2xl p-12 flex flex-col items-center justify-center text-gray-400">
              <FiMusic className="text-5xl mb-4 opacity-50" />
              <h3 className="font-bold text-lg text-white">No playlists found</h3>
            </div>
          )}
        </div>
      )}

      {/* No Results State */}
      {!hasResults && (
        <div className="flex-1 flex flex-col items-center justify-center py-20 text-center">
          <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center mb-6">
            <FiSearch size={32} className="text-gray-400" />
          </div>
          <h3 className="text-xl font-bold text-white mb-2">
            No results found
          </h3>
          <p className="text-gray-400 max-w-md mx-auto mb-6">
            Try checking for typos or using broader keywords.
          </p>
        </div>
      )}
    </div>
  );
};

export default SearchResults;
