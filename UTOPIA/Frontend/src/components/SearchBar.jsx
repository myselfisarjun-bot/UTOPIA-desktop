import { useState, useEffect, useRef, useCallback } from 'react';
import { FiSearch, FiX, FiLoader } from 'react-icons/fi';
import { searchVideos, searchPlaylists, getYouTubePlaylist, getSuggestions } from '../utils/api';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import SearchSuggestions from './SearchSuggestions';

const SearchBar = () => {
  const [query, setQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  // Suggestion state
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);

  const {
    setSearchResults,
    setCurrentView,
    addLocalTracks,
    addSearchQuery,
    searchHistory,
    recentlyPlayed,
    favorites,
    createPlaylist,
    setPlaylists
  } = useStore(useShallow(state => ({
    setSearchResults: state.setSearchResults,
    setCurrentView: state.setCurrentView,
    addLocalTracks: state.addLocalTracks,
    addSearchQuery: state.addSearchQuery,
    searchHistory: state.searchHistory,
    recentlyPlayed: state.recentlyPlayed,
    favorites: state.favorites,
    createPlaylist: state.createPlaylist,
    setPlaylists: state.setPlaylists,
  })));

  const inputRef = useRef(null);
  const containerRef = useRef(null);
  const debounceRef = useRef(null);
  const searchRequestRef = useRef(0);

  const clearDebounceTimer = useCallback(() => {
    const timeoutId = debounceRef.current;
    if (timeoutId) {
      clearTimeout(timeoutId);
      debounceRef.current = null;
    }
  }, []);

  // Focus on "/" keyboard shortcut
  useEffect(() => {
    const handleKeyPress = (e) => {
      if (e.key === '/' && document.activeElement !== inputRef.current) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyPress);
    return () => window.removeEventListener('keydown', handleKeyPress);
  }, []);

  // Click outside to close suggestions
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setShowSuggestions(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced suggestion fetching
  const fetchSuggestions = useCallback(async (searchQuery) => {
    // Intent-driven: Only show if there's a reason (typing or history)
    const trimmed = (searchQuery || '').trim();

    // API suggestions need 2+ chars, local matches need 1+ char
    // But if empty, we ONLY get history
    setIsFetchingSuggestions(true);

    try {
      const { suggestions: newSuggestions } = await getSuggestions(searchQuery, {
        searchHistory,
        recentlyPlayed,
        favorites
      });

      setSuggestions(newSuggestions);
      // Only show if we have an active search query OR we are explicitly showing history
      // Note: we'll handle the "show" logic in handleInputChange
      setSelectedIndex(-1);
    } catch (error) {
      console.warn('Suggestion fetch failed:', error.message);
    } finally {
      setIsFetchingSuggestions(false);
    }
  }, [searchHistory, recentlyPlayed, favorites]);

  // Show history on focus
  const handleInputFocus = () => {
    // ALWAYS refresh suggestions on focus to show current history
    fetchSuggestions(query);
    setShowSuggestions(true);
  };

  // Handle input change with debouncing
  const handleInputChange = (e) => {
    const newQuery = e.target.value;
    setQuery(newQuery);

    // Clear previous debounce timer
    clearDebounceTimer();

    // Immediately show suggestions UI if there is text
    if (newQuery.length > 0) {
      setShowSuggestions(true);
    }

    debounceRef.current = setTimeout(() => {
      fetchSuggestions(newQuery);
    }, 150);
  };

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      clearDebounceTimer();
    };
  }, [clearDebounceTimer]);

  // Handle keyboard navigation
  const handleKeyDown = (e) => {
    if (!showSuggestions || suggestions.length === 0) {
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex(prev =>
          prev < suggestions.length - 1 ? prev + 1 : prev
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1);
        break;
      case 'Enter':
        if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
          e.preventDefault();
          handleSuggestionSelect(suggestions[selectedIndex]);
        }
        break;
      case 'Escape':
        setShowSuggestions(false);
        setSelectedIndex(-1);
        break;
      default:
        break;
    }
  };

  // Handle suggestion selection
  const handleSuggestionSelect = (suggestion) => {
    const searchText = suggestion.text;
    setQuery(searchText);
    setShowSuggestions(false);
    setSelectedIndex(-1);

    // If it's a video with ID, we could play it directly
    // For now, just trigger search with the text
    performSearch(searchText);
  };

  const performSearch = async (searchQuery) => {
    if (!searchQuery.trim()) return;

    const requestId = searchRequestRef.current + 1;
    searchRequestRef.current = requestId;
    const isLatestSearchRequest = () => searchRequestRef.current === requestId;

    // Add to search history
    addSearchQuery(searchQuery);

    setIsLoading(true);
    setError(null);
    setShowSuggestions(false);
    useStore.getState().setSearchResultPlaylists([]);

    // Check for YouTube Playlist URL
    const playlistRegex = /[?&]list=([^#\\&\?]+)/;
    const match = searchQuery.match(playlistRegex);

    if (match && match[1]) {
      const playlistId = match[1];

      try {
        if (!isLatestSearchRequest()) return;
        const playlistData = await getYouTubePlaylist(playlistId);
        if (!isLatestSearchRequest()) return;

        if (playlistData.videos.length === 0) {
          throw new Error('Playlist is empty or contains only Shorts.');
        }

        addLocalTracks(playlistData.videos);

        import('../recommendation/engine').then(({ initRecommendationEngine }) => {
          initRecommendationEngine(playlistData.videos);
        });

        const newPlaylist = createPlaylist(playlistData.title);
        const trackData = playlistData.videos.map((video) => ({
          id: video.id,
          title: video.title || 'Unknown',
          artist: video.artist || video.channelTitle || 'Unknown',
          duration: video.duration || 0,
          thumbnail: video.thumbnail || '',
          thumbnailHigh: video.thumbnailHigh || video.thumbnail || '',
        }));
        const importedPlaylist = {
          ...newPlaylist,
          description: 'Imported from YouTube',
          source: 'youtube',
          songIds: trackData.map((track) => track.id),
          songs: trackData,
          thumbnail: trackData[0]?.thumbnail || '',
        };
        const currentPlaylists = useStore.getState().playlists || [];
        setPlaylists(currentPlaylists.map((playlist) => (
          playlist.id === newPlaylist.id ? importedPlaylist : playlist
        )));

        useStore.getState().showToast('Playlist Imported Successfully');

        setQuery('');
        setCurrentView(`playlist/${newPlaylist.id}`);
        return;

      } catch (err) {
        if (!isLatestSearchRequest()) return;
        console.error('Playlist import failed:', err);
        setError(`Failed to import playlist: ${err.message}`);
        return;
      }
    }

    try {
      const { playlists, setSearchResultPlaylists, setSearchResults } = useStore.getState();
      const lowerQuery = searchQuery.toLowerCase();

      // 1. Local Playlist Search (always instant)
      const matchedPlaylists = playlists.filter(playlist => {
        return playlist.title.toLowerCase().includes(lowerQuery);
      });

      // 2. Parallel API Requests (Performance)
      // We use Promise.allSettled to ensure that if playlists fail, videos still show (and vice versa)
      if (!isLatestSearchRequest()) return;
      const [videoResults, playlistResults] = await Promise.allSettled([
        searchVideos(searchQuery),
        searchPlaylists(searchQuery, 50)
      ]);

      if (!isLatestSearchRequest()) return;

      let finalVideos = [];
      let finalPlaylists = [...matchedPlaylists];
      let searchErrors = [];

      if (videoResults.status === 'fulfilled') {
        finalVideos = videoResults.value;
      } else {
        console.error('Video search failed:', videoResults.reason);
        searchErrors.push('Video search failed');
      }

      if (playlistResults.status === 'fulfilled') {
        finalPlaylists = [...finalPlaylists, ...playlistResults.value];
      } else {
        console.error('Playlist search failed:', playlistResults.reason);
        searchErrors.push('YouTube playlist search failed');
      }

      setSearchResults(finalVideos);
      setSearchResultPlaylists(finalPlaylists);

      if (searchErrors.length > 0) {
        setError(`Warning: ${searchErrors.join(', ')}`);
      }

      setCurrentView('search');

      if (finalVideos.length === 0 && finalPlaylists.length === 0 && searchErrors.length === 0) {
        setError('No results found. Try different keywords.');
      }
    } catch (error) {
      if (!isLatestSearchRequest()) return;

      if (error.message === 'CANCELLED') {
        return;
      }
      console.error('Search error:', error);
      setError(error.message || 'Search failed.');
      setSearchResults([]);
      useStore.getState().setSearchResultPlaylists([]);
    } finally {
      if (isLatestSearchRequest()) {
        setIsLoading(false);
        // Auto-close lyrics if open to show results
        if (useStore.getState().showLyrics) {
          useStore.getState().toggleLyrics();
        }
      }
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    performSearch(trimmed);
  };

  const clearSearch = () => {
    setQuery('');
    setSuggestions([]);
    setShowSuggestions(false);

    // Navigate back to home when clearing search to avoid blank screen
    // The search results will naturally be replaced by home content
    if (useStore.getState().currentView === 'search') {
      setCurrentView('home');
    }
  };

  return (
    <div className="w-full max-w-xl mx-2" ref={containerRef}>
      <form onSubmit={handleSearch} className="relative flex items-center w-full group/search">
        <div className="relative w-full min-w-0 flex items-center transition-all">
          {/* Portal Input Wrapper */}
          <div className="flex items-center w-full min-w-0 h-12 px-4 transition-all duration-300 bg-white/5 hover:bg-white/10 border border-white/10 rounded-md group-focus-within/search:bg-black group-focus-within/search:border-white group-focus-within/search:shadow-[0_0_20px_rgba(255,255,255,0.4)] relative">
            <FiSearch className="text-gray-400 text-lg mr-3 group-focus-within/search:text-white transition-colors" />

            <input
              ref={inputRef}
              type="text"
              aria-label="Search songs, artists, and albums"
              value={query}
              onFocus={handleInputFocus}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder="Search for songs, artists, albums..."
              className="w-full min-w-0 bg-transparent border-none outline-none text-base text-white placeholder-gray-400/70 font-normal tracking-wide overflow-hidden text-ellipsis"
              autoComplete="off"
            />

            <div className="flex items-center gap-2 ml-2">
              {(isLoading || isFetchingSuggestions) && (
                <FiLoader className="w-4 h-4 text-white animate-spin" />
              )}
              {query && !isLoading && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={clearSearch}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <FiX size={18} />
                </button>
              )}
            </div>
          </div>

          {/* Suggestions dropdown (Portal Glass) */}
          {showSuggestions && (
            <SearchSuggestions
              suggestions={suggestions}
              selectedIndex={selectedIndex}
              onSelect={(suggestion) => {
                handleSuggestionSelect(suggestion);
              }}
              onHover={setSelectedIndex}
              isLoading={isFetchingSuggestions}
              query={query}
            />
          )}
        </div>
      </form>

      {error && (
        <div className="absolute top-16 left-0 right-0 mt-2 text-xs text-red-400 bg-red-900/20 border border-red-500/50 p-2 rounded backdrop-blur-sm font-mono animate-enter">
          Error: {error}
        </div>
      )}
    </div>
  );
};

export default SearchBar;
