import React, { useState, useEffect, useRef, useCallback } from 'react';
import { FiSearch, FiUser, FiSettings, FiActivity, FiChevronLeft, FiChevronRight, FiClock } from 'react-icons/fi';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { getSuggestions } from '../utils/api';
import SpotlightCard from './SpotlightCard';
import logo from '@logos/logo-white.png';

const HeaderBar = () => {
    const [searchQuery, setSearchQuery] = useState('');
    const [suggestionsVisibility, setSuggestionsVisibility] = useState({ isOpen: false, view: '' });
    const [profileMenuVisibility, setProfileMenuVisibility] = useState({ isOpen: false, view: '' });
    const [suggestions, setSuggestions] = useState([]);
    const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);
    const debounceRef = useRef(null);
    const blurTimeoutRef = useRef(null);
    const requestIdRef = useRef(0);
    const profileMenuRef = useRef(null);
    const {
        currentView,
        setCurrentView,
        performSearch,
        goBack,
        goForward,
        navigationIndex,
        navigationStack,
        searchHistory,
        clearSearchHistory,
        recentlyPlayed,
        favorites,
        isFullScreen,
        userProfile
    } = useStore(useShallow(state => ({
        currentView: state.currentView,
        setCurrentView: state.setCurrentView,
        performSearch: state.performSearch,
        goBack: state.goBack,
        goForward: state.goForward,
        navigationIndex: state.navigationIndex,
        navigationStack: state.navigationStack,
        searchHistory: state.searchHistory,
        clearSearchHistory: state.clearSearchHistory,
        recentlyPlayed: state.recentlyPlayed,
        favorites: state.favorites,
        isFullScreen: state.isFullScreen,
        userProfile: state.userProfile,
    })));

    const canGoBack = navigationIndex > 0;
    const canGoForward = navigationIndex < navigationStack.length - 1;
    const profileName = userProfile?.displayName || 'Utopia Listener';
    const profileEmail = userProfile?.email || `@${userProfile?.handle || 'utopia-listener'}`;
    const profileInitial = profileName.trim().charAt(0).toUpperCase() || 'U';
    const showSuggestions = suggestionsVisibility.isOpen && suggestionsVisibility.view === currentView;
    const showProfileMenu = profileMenuVisibility.isOpen && profileMenuVisibility.view === currentView;

    const setShowSuggestions = useCallback((isOpen) => {
        setSuggestionsVisibility({ isOpen: Boolean(isOpen), view: isOpen ? currentView : '' });
    }, [currentView]);

    const setShowProfileMenu = useCallback((nextValue) => {
        setProfileMenuVisibility((previous) => {
            const isCurrentlyOpen = previous.isOpen && previous.view === currentView;
            const isOpen = typeof nextValue === 'function'
                ? Boolean(nextValue(isCurrentlyOpen))
                : Boolean(nextValue);

            return { isOpen, view: isOpen ? currentView : '' };
        });
    }, [currentView]);

    const fetchSuggestions = useCallback((query) => {
        const trimmed = (query || '').trim();
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;

        if (!trimmed) {
            setSuggestions([]);
            setIsFetchingSuggestions(false);
            return;
        }

        // 1) Fast local suggestions (history/recent/favorites)
        getSuggestions(query, {
            searchHistory,
            recentlyPlayed,
            favorites
        }, { skipApi: true }).then(({ suggestions: localSuggestions }) => {
            if (requestIdRef.current !== requestId) return;
            setSuggestions(localSuggestions);
        }).catch((error) => {
            if (requestIdRef.current !== requestId) return;
            console.warn('[HeaderBar] Local suggestion fetch failed:', error?.message || error);
        });

        // 2) Enrich with API suggestions for 2+ chars
        if (trimmed.length < 2) {
            setIsFetchingSuggestions(false);
            return;
        }

        setIsFetchingSuggestions(true);
        getSuggestions(query, {
            searchHistory,
            recentlyPlayed,
            favorites
        }).then(({ suggestions: newSuggestions }) => {
            if (requestIdRef.current !== requestId) return;
            setSuggestions(newSuggestions);
        }).catch((error) => {
            if (requestIdRef.current !== requestId) return;
            console.warn('[HeaderBar] Suggestion fetch failed:', error?.message || error);
        }).finally(() => {
            if (requestIdRef.current !== requestId) return;
            setIsFetchingSuggestions(false);
        });
    }, [searchHistory, recentlyPlayed, favorites]);

    const clearDebounceTimer = useCallback(() => {
        if (debounceRef.current) {
            window.clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }
    }, []);

    const clearBlurTimer = useCallback(() => {
        if (blurTimeoutRef.current) {
            window.clearTimeout(blurTimeoutRef.current);
            blurTimeoutRef.current = null;
        }
    }, []);

    useEffect(() => {
        return () => {
            clearDebounceTimer();
            clearBlurTimer();
        };
    }, [clearBlurTimer, clearDebounceTimer]);

    useEffect(() => {
        if (!showProfileMenu) return undefined;

        const handlePointerDown = (event) => {
            if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) {
                setShowProfileMenu(false);
            }
        };

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setShowProfileMenu(false);
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [showProfileMenu, setShowProfileMenu]);

    const isImmersiveView = isFullScreen || currentView === 'lyrics' || currentView === 'playing';

    return (
        <header
            className={`${isImmersiveView ? 'absolute' : 'sticky'} top-0 left-0 right-0 h-16 z-[1000] flex items-center px-3 sm:px-6 justify-between flex-shrink-0 transition-all duration-500`}
            style={{
                background: isImmersiveView ? 'transparent' : 'rgba(18,18,18,0.95)',
                backdropFilter: isImmersiveView ? 'blur(20px)' : 'blur(8px)',
                WebkitBackdropFilter: isImmersiveView ? 'blur(20px)' : 'blur(8px)',
            }}
        >
            {/* 1. Logo & Universal Navigation */}
            <div className="hidden sm:flex items-center gap-4">
                {/* Logo */}
                <button
                    type="button"
                    aria-label="Go to home"
                    className="flex items-center gap-2 cursor-pointer group flex-shrink-0 transition-opacity duration-300 select-none"
                    onClick={() => setCurrentView('home')}
                >
                    <img
                        src={logo}
                        alt="UTOPIA"
                        className="h-11 w-auto filter drop-shadow-[0_0_8px_rgba(255,255,255,0.3)] transition-all group-hover:scale-110 pointer-events-none"
                        draggable="false"
                        onContextMenu={(e) => e.preventDefault()}
                    />
                </button>

                {/* Back / Forward Navigation */}
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-label="Go back"
                        onClick={goBack}
                        disabled={!canGoBack}
                        className={`w-11 h-11 rounded-full flex items-center justify-center transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) ${canGoBack ? 'bg-white/10 text-white hover:bg-white/20 active:scale-90' : 'text-white/20 cursor-not-allowed'}`}
                    >
                        <FiChevronLeft size={20} />
                    </button>
                    <button
                        type="button"
                        aria-label="Go forward"
                        onClick={goForward}
                        disabled={!canGoForward}
                        className={`w-11 h-11 rounded-full flex items-center justify-center transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) ${canGoForward ? 'bg-white/10 text-white hover:bg-white/20 active:scale-90' : 'text-white/20 cursor-not-allowed'}`}
                    >
                        <FiChevronRight size={20} />
                    </button>
                </div>
            </div>

            {/* 2. Search Bar - Absolutely Centered */}
            <div className="absolute left-3 right-16 top-1/2 -translate-y-1/2 group pointer-events-none sm:left-1/2 sm:right-auto sm:w-[300px] sm:-translate-x-1/2">
                <div
                    className="flex items-center px-4 h-12 rounded-full transition-all duration-300 w-full pointer-events-auto"
                    style={{
                        background: 'rgba(255,255,255,0.1)',
                        border: '1px solid transparent'
                    }}
                >
                    <FiSearch className="text-gray-400 text-lg mr-3 flex-shrink-0" />
                    <input
                        type="text"
                        aria-label="Search music"
                        className="bg-transparent border-none outline-none text-white text-sm w-full h-full placeholder-gray-400 min-w-0"
                        placeholder="Search music..."
                        value={searchQuery}
                        onChange={(e) => {
                            const nextQuery = e.target.value;
                            setSearchQuery(nextQuery);
                            setShowSuggestions(true);

                            clearDebounceTimer();

                            debounceRef.current = window.setTimeout(() => {
                                fetchSuggestions(nextQuery);
                            }, 150);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && searchQuery.trim()) {
                                setShowSuggestions(false);
                                performSearch(searchQuery);
                            }
                        }}
                        onFocus={() => {
                            clearBlurTimer();
                            setShowSuggestions(true);
                            fetchSuggestions(searchQuery);
                        }} // Open on focus
                        onClick={() => {
                            clearBlurTimer();
                            setShowSuggestions(true);
                        }} // Open on click (if already focused)
                        onBlur={() => {
                            clearBlurTimer();
                            blurTimeoutRef.current = window.setTimeout(() => {
                                setShowSuggestions(false);
                                blurTimeoutRef.current = null;
                            }, 200);
                        }}
                    />
                </div>

                {/* Suggestions / History Dropdown */}
                {showSuggestions && (
                    <div className="absolute top-12 left-0 w-full z-50 pointer-events-auto">
                        <SpotlightCard
                            className="w-full rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.5)] overflow-hidden"
                            spotlightColor="rgba(255,255,255,0.15)"
                        >
                            <div className="py-2" style={{ maxHeight: '400px', overflowY: 'auto' }}>
                                {/* Loading State */}
                                {isFetchingSuggestions && (
                                    <div className="px-4 py-3 flex items-center justify-center text-gray-400 gap-2">
                                        <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>
                                        <span className="text-xs">Searching...</span>
                                    </div>
                                )}

                                {searchQuery.trim().length >= 1 ? (
                                    <>
                                        {suggestions.map((suggestion) => {
                                            const suggestionText = typeof suggestion === 'string' ? suggestion : suggestion.text;
                                            const suggestionKey = typeof suggestion === 'string'
                                                ? `suggestion-${suggestion}`
                                                : `suggestion-${suggestion.id || suggestion.text || suggestion.artist || 'unknown'}`;

                                            return (
                                                <button
                                                    type="button"
                                                    key={suggestionKey}
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                    }}
                                                    onClick={() => {
                                                        setSearchQuery(suggestionText);
                                                        performSearch(suggestionText);
                                                        setShowSuggestions(false);
                                                    }}
                                                    className="w-full min-h-11 px-4 py-2 hover:bg-white/10 transition-all duration-[200ms] cursor-pointer text-sm text-gray-200 flex items-center gap-2 text-left"
                                                >
                                                    <FiSearch size={16} className="text-gray-400 flex-shrink-0" />
                                                    {suggestionText}
                                                </button>
                                            );
                                        })}
                                        {!isFetchingSuggestions && suggestions.length === 0 && (
                                            <div className="px-4 py-4 text-center text-gray-500 text-sm italic">
                                                No suggestions yet...
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    // Show History when no query
                                    <>
                                        {searchHistory.length > 0 && (
                                            <div className="px-4 py-2 text-[10px] font-black text-white/40 uppercase tracking-widest flex justify-between items-center">
                                                <span>Recent Searches</span>
                                                <button type="button" onClick={(e) => { e.stopPropagation(); clearSearchHistory(); }} className="min-h-11 min-w-11 px-2 rounded-lg hover:text-white/80 hover:bg-white/10 transition-colors text-[9px]">Clear</button>
                                            </div>
                                        )}
                                        {searchHistory.slice(0, 10).map((historyItem) => (
                                            <button
                                                type="button"
                                                key={`history-${historyItem}`}
                                                onMouseDown={(e) => {
                                                    e.preventDefault();
                                                }}
                                                onClick={() => {
                                                    setSearchQuery(historyItem);
                                                    performSearch(historyItem);
                                                    setShowSuggestions(false);
                                                }}
                                                className="w-full min-h-11 px-4 py-2 hover:bg-white/10 transition-all duration-[200ms] cursor-pointer text-sm text-gray-200 flex items-center gap-2 group text-left"
                                            >
                                                <FiClock size={16} className="text-gray-400 group-hover:text-white transition-colors flex-shrink-0" />
                                                {historyItem}
                                            </button>
                                        ))}
                                        {searchHistory.length === 0 && (
                                            <div className="px-4 py-4 text-center text-gray-500 text-sm italic">
                                                Type to search...
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </SpotlightCard>
                    </div>
                )}
            </div>

            {/* 3. User Profile Only */}
            <div className="ml-auto flex items-center gap-4">
                {/* User Profile */}
                <div className="relative" ref={profileMenuRef}>
                    <button
                        type="button"
                        aria-label="Open profile menu"
                        aria-expanded={showProfileMenu}
                        className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-black font-semibold text-sm hover:scale-105 active:scale-95 transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1)"
                        onClick={() => setShowProfileMenu(!showProfileMenu)}
                    >
                        {profileInitial}
                    </button>

                    {/* Profile Dropdown */}
                    {showProfileMenu && (
                        <div className="absolute top-12 right-0 w-60 z-50 animate-in fade-in zoom-in-95 duration-200">
                            <SpotlightCard className="w-full rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.5)] overflow-hidden" spotlightColor="rgba(255,255,255,0.15)">
                                <div className="py-1">
                                    <div className="px-4 py-3 border-b border-white/10 mb-1">
                                        <p className="text-sm font-bold text-white truncate">{profileName}</p>
                                        <p className="text-xs text-gray-400 truncate">{profileEmail}</p>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => { setCurrentView('profile'); setShowProfileMenu(false); }}
                                        className="w-full min-h-11 text-left px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 transition-all duration-[200ms] flex items-center gap-3"
                                    >
                                        <FiUser size={16} /> Profile
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setCurrentView('settings'); setShowProfileMenu(false); }}
                                        className="w-full min-h-11 text-left px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 transition-all duration-[200ms] flex items-center gap-3"
                                    >
                                        <FiSettings size={16} /> Settings
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setCurrentView('profile'); setShowProfileMenu(false); }}
                                        className="w-full min-h-11 text-left px-4 py-2.5 text-sm text-gray-200 hover:bg-white/10 transition-all duration-[200ms] flex items-center gap-3"
                                    >
                                        <FiActivity size={16} /> Stats
                                    </button>
                                    <div className="h-px bg-white/10 my-1"></div>
                                    <div className="px-4 py-2.5 text-xs text-gray-500 font-bold uppercase tracking-[0.16em]">
                                        Local session
                                    </div>
                                </div>
                            </SpotlightCard>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
};

export default HeaderBar;
