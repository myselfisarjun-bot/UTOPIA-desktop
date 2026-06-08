import React, { useReducer, useState, useEffect, useRef } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import {
    FiCheckCircle,
    FiCornerUpRight,
    FiList,
    FiMoreHorizontal,
    FiMusic,
    FiPlusCircle,
    FiShare2,
} from 'react-icons/fi';
import SpotlightCard from './SpotlightCard';
import { getArtistInfo } from '../utils/api';
import { writeTextToClipboard } from '../utils/clipboard';

const artistStateReducer = (state, action) => {
    switch (action.type) {
        case 'loading':
            return { info: null, loading: true };
        case 'loaded':
            return { info: action.info || null, loading: false };
        case 'idle':
        default:
            return { info: null, loading: false };
    }
};

const isCancelledArtistRequest = (error) => (
    error?.name === 'AbortError' ||
    error?.name === 'CanceledError' ||
    error?.message === 'CANCELLED' ||
    error?.code === 'ERR_CANCELED'
);

const RightSidebar = () => {
    const {
        currentTrack,
        favorites,
        toggleFavorite,
        addToQueue,
        playTrackNext,
        showToast,
    } = useStore(useShallow(state => ({
        currentTrack: state.currentTrack,
        favorites: state.favorites,
        toggleFavorite: state.toggleFavorite,
        addToQueue: state.addToQueue,
        playTrackNext: state.playTrackNext,
        showToast: state.showToast,
    })));
    const [artistState, dispatchArtistState] = useReducer(artistStateReducer, { info: null, loading: false });
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const menuRef = useRef(null);

    useEffect(() => {
        let isMounted = true;
        if (!currentTrack?.artist) {
            dispatchArtistState({ type: 'idle' });
            return () => { isMounted = false; };
        }

        const controller = new AbortController();
        dispatchArtistState({ type: 'loading' });
        getArtistInfo(currentTrack.artist, { signal: controller.signal })
            .then(info => {
                if (isMounted) {
                    dispatchArtistState({ type: 'loaded', info });
                }
            })
            .catch(error => {
                if (isCancelledArtistRequest(error) || controller.signal.aborted) {
                    return;
                }

                if (isMounted) {
                    console.warn('[RightSidebar] Artist info unavailable:', error?.message || error);
                    dispatchArtistState({ type: 'idle' });
                }
            });

        return () => {
            isMounted = false;
            controller.abort();
        };
    }, [currentTrack?.artist]);

    useEffect(() => {
        if (!isMenuOpen) return undefined;

        const handlePointerDown = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setIsMenuOpen(false);
            }
        };

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setIsMenuOpen(false);
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isMenuOpen]);

    if (!currentTrack) return null;

    const isTrackSaved = favorites.some(track => track.id === currentTrack.id);
    const artistInfo = artistState.info;
    const isLoadingArtist = artistState.loading;
    const subscriberLabel = artistInfo?.subscribers
        ? `${artistInfo.subscribers}${/subscribers$/i.test(artistInfo.subscribers) ? '' : ' subscribers'}`
        : null;
    const hasValidVideoCount = Number.isFinite(artistInfo?.videoCount) && artistInfo.videoCount >= 0;
    const trackArtworkUrl = typeof currentTrack.thumbnail === 'string' && currentTrack.thumbnail.trim()
        ? currentTrack.thumbnail.replace('w60-', 'w400-').replace('w120-', 'w400-')
        : '';
    const artistArtworkUrl = typeof artistInfo?.thumbnail === 'string' && artistInfo.thumbnail.trim()
        ? artistInfo.thumbnail
        : trackArtworkUrl;

    const handleToggleFavorite = () => {
        toggleFavorite(currentTrack);
    };

    const handleMenuAction = async (action) => {
        setIsMenuOpen(false);

        if (action === 'playNext') {
            playTrackNext(currentTrack);
            return;
        }

        if (action === 'addToQueue') {
            addToQueue(currentTrack);
            return;
        }

        if (action === 'toggleFavorite') {
            handleToggleFavorite();
            return;
        }

        if (action === 'share') {
            const shareUrl = currentTrack.id ? `https://www.youtube.com/watch?v=${currentTrack.id}` : '';
            if (!shareUrl) {
                showToast('Share link unavailable', 'error');
                return;
            }

            const copied = await writeTextToClipboard(shareUrl);
            showToast(copied ? 'Link copied to clipboard' : 'Failed to copy link', copied ? 'success' : 'error');
        }
    };

    return (
        <aside className="h-[96%] min-h-0 flex flex-col py-4 font-sans pointer-events-auto z-50 mr-4">
            {/* Use SpotlightCard as the container */}
            <SpotlightCard className="w-[280px] h-full min-h-0 rounded-2xl animate-in slide-in-from-right duration-300 shadow-2xl">
                <div className="w-full h-full min-h-0 p-4 flex flex-col gap-6 overflow-y-auto overflow-x-hidden hover-scrollbar">
                    {/* Header */}
                    <div className="flex items-center justify-between flex-shrink-0 relative" ref={menuRef}>
                        <h3 className="font-bold text-white text-base">Now Playing</h3>
                        <button
                            className={`w-11 h-11 -mr-2 flex items-center justify-center rounded-full transition-colors ${isMenuOpen ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white hover:bg-white/10'}`}
                            aria-label="More options"
                            aria-expanded={isMenuOpen}
                            type="button"
                            onClick={() => setIsMenuOpen((open) => !open)}
                        >
                            <FiMoreHorizontal size={20} />
                        </button>

                        {isMenuOpen && (
                            <div className="absolute right-0 top-10 z-30 w-52 rounded-xl border border-white/10 bg-[#181818]/95 py-2 shadow-[0_16px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl">
                                <MenuButton icon={<FiCornerUpRight />} label="Play next" onClick={() => handleMenuAction('playNext')} />
                                <MenuButton icon={<FiList />} label="Add to queue" onClick={() => handleMenuAction('addToQueue')} />
                                <MenuButton
                                    icon={isTrackSaved ? <FiCheckCircle /> : <FiPlusCircle />}
                                    label={isTrackSaved ? 'Remove from Library' : 'Add to Library'}
                                    active={isTrackSaved}
                                    onClick={() => handleMenuAction('toggleFavorite')}
                                />
                                <div className="mx-2 my-1 h-px bg-white/10" />
                                <MenuButton icon={<FiShare2 />} label="Copy link" onClick={() => handleMenuAction('share')} />
                            </div>
                        )}
                    </div>

                    {/* Album Art - Large */}
                    <div className="w-full aspect-square flex-shrink-0 rounded-lg overflow-hidden shadow-2xl relative group">
                        {trackArtworkUrl ? (
                            <img
                                src={trackArtworkUrl}
                                alt={currentTrack.title}
                                className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                            />
                        ) : (
                            <div
                                className="w-full h-full flex items-center justify-center bg-gradient-to-br from-white/15 via-white/8 to-white/5 text-white/45"
                                aria-label={`${currentTrack.title} artwork unavailable`}
                            >
                                <FiMusic size={72} aria-hidden="true" />
                            </div>
                        )}
                    </div>

                    {/* Info */}
                    <div className="flex flex-col gap-1 flex-shrink-0">
                        <div className="flex items-start justify-between gap-2">
                            <h2 className="text-2xl font-bold text-white leading-tight line-clamp-2">
                                {currentTrack.title}
                            </h2>
                            <button
                                className={`mt-1 w-11 h-11 flex items-center justify-center rounded-full transition-all active:scale-95 flex-shrink-0 ${isTrackSaved ? 'text-white' : 'text-gray-400 hover:text-white'}`}
                                title={isTrackSaved ? 'Remove from Library' : 'Add to Library'}
                                aria-label={isTrackSaved ? 'Remove from Library' : 'Add to Library'}
                                aria-pressed={isTrackSaved}
                                type="button"
                                onClick={handleToggleFavorite}
                            >
                                {isTrackSaved ? <FiCheckCircle size={22} /> : <FiPlusCircle size={22} />}
                            </button>
                        </div>
                        <p className="text-base text-gray-400 font-medium truncate">
                            {currentTrack.artist}
                        </p>
                    </div>

                    {/* Artist Card / About */}
                    <div className="mt-auto flex-shrink-0 bg-[#282828]/50 rounded-lg p-4 relative overflow-hidden border border-white/5">
                        <div className="absolute top-0 left-0 w-full h-24 bg-gradient-to-b from-black/50 to-transparent z-10"></div>

                        {/* Artist Image Background */}
                        <div className="flex flex-col gap-3 relative z-20">
                            <span className="text-xs font-bold text-white uppercase tracking-wider">About the artist</span>
                            <div className="w-12 h-12 rounded-full bg-gray-700 overflow-hidden">
                                {artistArtworkUrl ? (
                                    <img
                                        src={artistArtworkUrl}
                                        className="w-full h-full object-cover opacity-80"
                                        alt="Artist"
                                    />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center text-white/55" aria-hidden="true">
                                        <FiMusic size={20} />
                                    </div>
                                )}
                            </div>
                            <div>
                                <p className="text-white font-bold text-base">{artistInfo?.name || currentTrack.artist}</p>
                                {isLoadingArtist ? (
                                    <p className="text-gray-400 text-xs mt-2 animate-pulse">Loading info...</p>
                                ) : artistInfo ? (
                                    <div className="mt-2 text-xs text-gray-400 flex flex-col gap-1">
                                        {subscriberLabel ? (
                                            <p>{subscriberLabel}</p>
                                        ) : null}
                                        {hasValidVideoCount ? (
                                            <p>{artistInfo.videoCount.toLocaleString()} videos</p>
                                        ) : null}
                                        {!subscriberLabel && !hasValidVideoCount ? (
                                            <p>Channel stats unavailable.</p>
                                        ) : null}
                                    </div>
                                ) : (
                                    <p className="text-gray-400 text-xs mt-2 line-clamp-2">
                                        Artist information unavailable.
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </SpotlightCard>
        </aside>
    );
};

const MenuButton = ({ icon, label, onClick, active = false }) => (
    <button
        type="button"
        className={`w-full min-h-11 px-3 py-2.5 text-left text-sm font-medium flex items-center gap-3 transition-colors ${active ? 'text-white' : 'text-gray-400 hover:text-white hover:bg-white/5'}`}
        onClick={onClick}
    >
        <span className="text-base flex-shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
    </button>
);

export default RightSidebar;
