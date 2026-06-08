import React, { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
    FiMoreVertical,
    FiPlay,
    FiPlus,
    FiHeart,
    FiDownload,
    FiShare2,
    FiList,
    FiCornerUpRight
} from 'react-icons/fi';
import { FaHeart } from 'react-icons/fa';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import PlaylistSelector from './PlaylistSelector';
import { API_BASE, appendApiAuthToken } from '../utils/api';
import { writeTextToClipboard } from '../utils/clipboard';

const FALLBACK_MENU_SIZE = { width: 224, height: 280 };
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1F]/g;

const getDownloadFilename = (track) => {
    const title = String(track?.title || 'UTOPIA Track').replace(INVALID_FILENAME_CHARS, '_').trim();
    const artist = String(track?.artist || 'Unknown Artist').replace(INVALID_FILENAME_CHARS, '_').trim();
    const baseName = `${title || 'UTOPIA Track'} - ${artist || 'Unknown Artist'}`.replace(/\s+/g, ' ').slice(0, 180);
    return `${baseName || 'UTOPIA Track'}.mp3`;
};

const SongMenu = ({ track, variant = 'default', icon: Icon = FiMoreVertical }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const [showPlaylistSelector, setShowPlaylistSelector] = useState(false);
    const [transformOrigin, setTransformOrigin] = useState('top right');

    const triggerRef = useRef(null);
    const menuRef = useRef(null);
    const isOpenRef = useRef(isOpen);
    isOpenRef.current = isOpen;

    const {
        playTrackNext,
        addToQueue,
        toggleFavorite,
        favorites,
        showToast
    } = useStore(useShallow(state => ({
        playTrackNext: state.playTrackNext,
        addToQueue: state.addToQueue,
        toggleFavorite: state.toggleFavorite,
        favorites: state.favorites,
        showToast: state.showToast,
    })));

    const favoriteTrackIds = useMemo(() => new Set(favorites.map(favoriteTrack => favoriteTrack.id)), [favorites]);
    const favorite = track ? favoriteTrackIds.has(track.id) : false;

    // Local handlers for actions not in store
    const handleDownload = async () => {
        if (!track?.id) return;

        if (track.isLocal) {
            showToast('Download is only available for streaming tracks.', 'info');
            return;
        }

        const params = appendApiAuthToken(new URLSearchParams({
            url: `https://www.youtube.com/watch?v=${track.id}`,
            download: '1',
        }));
        const downloadUrl = `${API_BASE}/mp3?${params.toString()}`;

        showToast(`Preparing download: ${track.title || 'track'}`);

        try {
            const response = await fetch(downloadUrl);
            if (!response.ok) {
                let detail = '';
                try {
                    detail = await response.text();
                } catch {
                    detail = '';
                }

                throw new Error(detail || `Download failed with status ${response.status}`);
            }

            const blob = await response.blob();
            if (!blob.size) {
                throw new Error('The downloaded file was empty.');
            }

            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = getDownloadFilename(track);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
            showToast(`Downloaded: ${track.title || 'track'}`, 'success');
        } catch (error) {
            console.warn('[SongMenu] Download failed:', error);
            showToast(`Download failed: ${error.message || 'Try again later.'}`, 'error');
        }
    };


    const handleShare = async () => {
        if (!track?.id) {
            showToast('Share link unavailable', 'error');
            return;
        }

        const url = `https://www.youtube.com/watch?v=${track.id}`;
        const copied = await writeTextToClipboard(url);
        showToast(copied ? 'Link copied to clipboard!' : 'Failed to copy link', copied ? 'success' : 'error');
    };

    const handleAction = (action) => {
        setIsOpen(false);
        if (!track) return;

        switch (action) {
            case 'playNext':
                playTrackNext(track);
                break;
            case 'addToQueue':
                addToQueue(track);
                break;
            case 'toggleFavorite':
                toggleFavorite(track);
                break;
            case 'download':
                void handleDownload();
                break;
            case 'saveToPlaylist':
                setShowPlaylistSelector(true);
                break;
            case 'share':
                void handleShare();
                break;
            default:
                break;
        }
    };

    // Dynamic position calculation
    const updatePosition = useCallback(() => {
        if (!triggerRef.current) return;

        const rect = triggerRef.current.getBoundingClientRect();
        const measuredMenu = menuRef.current?.getBoundingClientRect();
        const menuWidth = measuredMenu?.width || FALLBACK_MENU_SIZE.width;
        const menuHeight = measuredMenu?.height || FALLBACK_MENU_SIZE.height;

        let top = rect.bottom;
        let left = rect.right - menuWidth;
        let newOrigin = 'top right';

        // Viewport Collision Handling
        const windowWidth = window.innerWidth;
        const windowHeight = window.innerHeight;

        // Space availability check
        const hasSpaceBelow = rect.bottom + menuHeight <= windowHeight;
        const hasSpaceAbove = rect.top - menuHeight >= 0;

        // Vertical adjustment
        if (!hasSpaceBelow && hasSpaceAbove) {
            top = rect.top - menuHeight;
            newOrigin = 'bottom right';
        } else if (!hasSpaceBelow) {
            top = Math.max(0, windowHeight - menuHeight);
            newOrigin = 'bottom right';
        }

        // Horizontal adjustment
        if (left < 0) {
            left = rect.left;
            newOrigin = newOrigin.replace('right', 'left');
        } else if (left + menuWidth > windowWidth) {
            left = Math.max(0, windowWidth - menuWidth);
        }

        setMenuPosition({ top, left });
        setTransformOrigin(newOrigin);
    }, []);

    // Position once the menu is rendered and measurable.
    useLayoutEffect(() => {
        if (isOpen) {
            updatePosition();
        }
    }, [isOpen, updatePosition]);

    // Close menu when clicking outside
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (!isOpenRef.current) return;

            if (menuRef.current && !menuRef.current.contains(event.target) &&
                triggerRef.current && !triggerRef.current.contains(event.target)) {
                setIsOpen(false);
            }
        };

        const handleReposition = () => {
            if (isOpenRef.current) {
                updatePosition();
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        window.addEventListener('resize', handleReposition);
        window.addEventListener('scroll', handleReposition, { passive: true });

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            window.removeEventListener('resize', handleReposition);
            window.removeEventListener('scroll', handleReposition);
        };
    }, [updatePosition]);

    return (
        <div className="relative inline-block">
            <button
                type="button"
                ref={triggerRef}
                aria-label={isOpen ? 'Close track options' : 'Open track options'}
                aria-expanded={isOpen}
                onClick={(e) => {
                    e.stopPropagation();
                    setIsOpen(!isOpen);
                }}
                className={`flex items-center justify-center rounded-full transition-all duration-300 ${variant === 'player'
                    ? 'w-[44px] h-[44px] text-gray-400 hover:text-white hover:bg-white/10 active:scale-95'
                    : 'w-11 h-11 text-white/60 hover:text-white hover:bg-white/10 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100'
                    }`}
                title="Options"
            >
                <Icon size={variant === 'player' ? 20 : 18} />
            </button>

            {isOpen && createPortal(
                <div
                    ref={menuRef}
                    style={{
                        position: 'fixed',
                        top: `${menuPosition.top}px`,
                        left: `${menuPosition.left}px`,
                        zIndex: 9999,
                        pointerEvents: 'auto',
                        transformOrigin: transformOrigin
                    }}
                    className="w-56 bg-[#181818]/95 backdrop-blur-xl border border-white/10 shadow-[0_10px_40px_rgba(0,0,0,0.5)] py-2 rounded-xl animate-in fade-in zoom-in-95 duration-200"
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="flex flex-col">
                        <MenuButton icon={<FiCornerUpRight />} label="Play Next" onClick={() => handleAction('playNext')} />
                        <MenuButton icon={<FiPlus />} label="Add to Queue" onClick={() => handleAction('addToQueue')} />
                        <MenuButton
                            icon={favorite ? <FaHeart className="text-red-500" /> : <FiHeart />}
                            label={favorite ? "Added to Liked" : "Add to Liked Songs"}
                            onClick={() => handleAction('toggleFavorite')}
                            accent={favorite}
                        />
                        <div className="h-px bg-white/10 my-1 mx-2" />
                        <MenuButton icon={<FiDownload />} label="Download MP3" onClick={() => handleAction('download')} />
                        <MenuButton icon={<FiList />} label="Save to Playlist" onClick={() => handleAction('saveToPlaylist')} />
                        <MenuButton icon={<FiShare2 />} label="Share Link" onClick={() => handleAction('share')} />
                    </div>
                </div>,
                document.body
            )}

            {showPlaylistSelector && (
                <PlaylistSelector
                    track={track}
                    onClose={() => setShowPlaylistSelector(false)}
                />
            )}
        </div>
    );
};

const MenuButton = ({ icon, label, onClick, accent }) => (
    <button
        type="button"
        onClick={(e) => {
            e.stopPropagation();
            onClick();
        }}
        className={`w-full min-h-11 text-left px-4 py-3 text-sm font-medium flex items-center gap-3 transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1) group relative overflow-hidden ${accent ? 'text-white hover:bg-white/5' : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
    >
        <div className={`text-base flex-shrink-0 transition-colors ${accent ? 'text-red-500' : 'group-hover:text-white'}`}>
            {icon}
        </div>
        <span className="truncate relative z-10">{label}</span>
        <div className="absolute left-0 bottom-0 top-0 w-0.5 bg-white opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 md:group-focus-within:opacity-100 transition-opacity" />
    </button>
);

export default SongMenu;
