import { useState, useRef } from 'react';
import {
    RiHome5Line, RiHome5Fill,
    RiCompass3Line, RiCompass3Fill,
    RiPulseLine, RiPulseFill,
    RiMusic2Line, RiMusic2Fill,
    RiHeart3Line, RiHeart3Fill,
    RiTimeLine, RiTimeFill,
    RiPlayListLine, RiPlayListFill,
    RiSettings4Line, RiSettings4Fill,
    RiUser3Line, RiUser3Fill,
    RiAddLine
} from 'react-icons/ri';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { LazyMotion, domAnimation, m } from 'framer-motion';
import logoWhite from '@logos/logo-white.png';

const SIDEBAR_BOTTOM_ITEMS = [
    { icon: RiUser3Line, activeIcon: RiUser3Fill, label: 'Profile', path: 'profile' },
    { icon: RiSettings4Line, activeIcon: RiSettings4Fill, label: 'Settings', path: 'settings' },
];

const Sidebar = () => {
    const { favorites, recentlyPlayed, localTracks, setShowQueue, currentView, setCurrentView, playlists, setCreatePlaylistModalOpen } = useStore(useShallow(state => ({
        favorites: state.favorites,
        recentlyPlayed: state.recentlyPlayed,
        localTracks: state.localTracks,
        setShowQueue: state.setShowQueue,
        currentView: state.currentView,
        setCurrentView: state.setCurrentView,
        playlists: state.playlists,
        setCreatePlaylistModalOpen: state.setCreatePlaylistModalOpen,
    })));

    const [mousePosition, setMousePosition] = useState({ x: 0, y: 0 });
    const [isHovering, setIsHovering] = useState(false);
    const containerRef = useRef(null);

    const handleMouseMove = (e) => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        setMousePosition({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    };

    const handleCreatePlaylist = (e) => {
        e.stopPropagation();
        setCreatePlaylistModalOpen(true);
    };

    const mainItems = [
        { icon: RiHome5Line, activeIcon: RiHome5Fill, label: 'Home', path: 'home' },
        { icon: RiCompass3Line, activeIcon: RiCompass3Fill, label: 'Explore', path: 'explore' },
        { icon: RiPulseLine, activeIcon: RiPulseFill, label: 'Smart Mix', path: 'smart-mix' },
        { icon: RiPlayListLine, activeIcon: RiPlayListFill, label: 'Library', path: 'library', count: playlists?.length || 0 },
        { icon: RiMusic2Line, activeIcon: RiMusic2Fill, label: 'Local Music', path: 'local', count: localTracks?.length || 0 },
        { icon: RiHeart3Line, activeIcon: RiHeart3Fill, label: 'Favorites', path: 'favorites', count: favorites.length },
        { icon: RiTimeLine, activeIcon: RiTimeFill, label: 'Recent', path: 'recent', count: recentlyPlayed.length },
        {
            icon: RiPlayListLine,
            activeIcon: RiPlayListFill,
            label: 'Queue',
            path: 'queue',
            action: () => {
                setShowQueue(true);
                setCurrentView('queue');
            }
        },
    ];

    return (
        <LazyMotion features={domAnimation}>
            <aside className="h-[96%] flex flex-col justify-center py-4 ml-4 font-sans pointer-events-auto z-50 group/dock">

                {/* The Glass Dock Container with Spotlight */}
                <div
                    ref={containerRef}
                    onMouseMove={handleMouseMove}
                    onMouseEnter={() => setIsHovering(true)}
                    onMouseLeave={() => setIsHovering(false)}
                    className="relative h-full flex flex-col glass-panel rounded-2xl w-[72px] group-hover/dock:w-[260px] transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) shadow-2xl p-[1px]"
                >
                    {/* Border Spotlight Gradient */}
                    <div
                        className="absolute inset-0 transition-opacity duration-500 ease-in-out pointer-events-none z-0 rounded-2xl"
                        style={{
                            opacity: isHovering ? 1 : 0,
                            background: `radial-gradient(180px circle at ${mousePosition.x}px ${mousePosition.y}px, rgba(255,255,255,0.35), transparent 60%)`
                        }}
                    />

                    {/* Inner Content Wrapper */}
                    <div className="relative flex flex-col h-full w-full bg-[#121212]/90 backdrop-blur-xl rounded-2xl overflow-hidden z-10 transition-colors duration-300">

                    {/* Inner Surface Spotlight */}
                    <div
                        className="pointer-events-none absolute -inset-px rounded-2xl opacity-0 transition-opacity duration-500"
                        style={{
                            opacity: isHovering ? 0.15 : 0,
                            background: `radial-gradient(400px circle at ${mousePosition.x}px ${mousePosition.y}px, rgba(255,255,255,0.2), transparent 40%)`
                        }}
                    />

                    {/* Logo Header */}
                    <div className="h-20 flex items-center flex-shrink-0 relative overflow-hidden pointer-events-none select-none touch-none z-20">
                        <div className="w-[70px] h-full flex-shrink-0 flex items-center justify-center z-10">
                            <img src={logoWhite} alt="Utopia" className="w-8 h-8 object-contain drop-shadow-[0_0_8px_rgba(255,255,255,0.5)]" />
                        </div>
                        <div className="opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300 whitespace-nowrap select-none absolute left-[70px]">
                            <h1 className="text-xl font-black tracking-tighter text-white select-none">UTOPIA</h1>
                        </div>
                    </div>

                    {/* Navigation Items */}
                    {/* FIX: overflow-y-auto ALWAYS to allow scrolling. scrollbar-none by default (hidden), scrollbar-thin on hover (visible). */}
                    <nav aria-label="Primary navigation" className="flex-1 overflow-x-hidden overflow-y-auto hover-scrollbar space-y-1 py-2 z-20">
                        {[...mainItems, ...SIDEBAR_BOTTOM_ITEMS].map((item) => {
                            const isActive = item.path === 'home' ? currentView === 'home' : currentView.startsWith(item.path);
                            const Icon = isActive ? item.activeIcon : item.icon;

                            return (
                                <button
                                    type="button"
                                    aria-label={item.label}
                                    aria-current={isActive ? 'page' : undefined}
                                    key={item.path}
                                    onClick={() => item.action ? item.action() : setCurrentView(item.path)}
                                    className={`
                      relative w-full h-12 flex items-center transition-colors duration-300 outline-none cursor-pointer select-none
                      ${isActive ? 'text-black' : 'text-neutral-400 hover:text-white'}
                    `}
                                    style={{ WebkitTapHighlightColor: "transparent" }}
                                >
                                    {/* Active Pill - Always visible (Reverted opacity change) */}
                                    {/* FIX 2: Ensure it is shown. No opacity class needed on the motion div itself, just render it. */}
                                    {isActive && (
                                        <m.div
                                            layoutId="active-pill"
                                            className="absolute inset-y-0 left-1 right-1 rounded-xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.1),0_1px_2px_rgba(0,0,0,0.06)]"
                                            transition={{
                                                type: "spring",
                                                stiffness: 350,
                                                damping: 28
                                            }}
                                        />
                                    )}

                                    {/* Icon Container - Centered within the collapsed button, fixed column when expanded */}
                                    <div className="w-full group-hover/dock:w-[70px] h-full flex-shrink-0 flex items-center justify-center z-10">
                                        <Icon className={`text-xl transition-all duration-300 ${isActive ? 'scale-110' : 'group-hover/dock:scale-110'}`} />
                                    </div>

                                    {/* Label */}
                                    <span className={`relative z-10 whitespace-nowrap font-bold text-[15px] opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300 ${isActive ? 'text-black' : ''}`}>
                                        {item.label}
                                    </span>

                                    {/* Count Badge */}
                                    {item.count !== undefined && item.count > 0 && (
                                        <span className={`relative z-10 ml-auto mr-3 text-[10px] font-bold px-2 py-0.5 rounded-full opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300 ${isActive ? 'bg-black/10 text-black' : 'bg-white/10 text-white'}`}>
                                            {item.count}
                                        </span>
                                    )}
                                </button>
                            );
                        })}

                        {/* Separator */}
                        <div className="h-px bg-white/10 mx-4 my-4 opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300" />

                        {/* Playlists */}
                        {(playlists || []).map((playlist) => {
                            const isActive = currentView === `playlist/${playlist.id}`;
                            return (
                                <button
                                    key={playlist.id}
                                    type="button"
                                    aria-label={`Open playlist ${playlist.title}`}
                                    aria-current={isActive ? 'page' : undefined}
                                    onClick={() => setCurrentView(`playlist/${playlist.id}`)}
                                    className={`relative w-full h-11 flex items-center transition-colors duration-200 outline-none cursor-pointer ${isActive ? 'text-black' : 'text-neutral-400 hover:text-white'}`}
                                >
                                    {isActive && (
                                        <m.div
                                            layoutId="active-pill"
                                            className="absolute inset-y-0 left-1 right-1 rounded-lg bg-white"
                                            transition={{ type: "spring", stiffness: 350, damping: 28 }}
                                        />
                                    )}
                                    <div className="w-full group-hover/dock:w-[70px] h-full flex-shrink-0 flex items-center justify-center z-10">
                                        <RiPlayListLine className="text-lg" />
                                    </div>
                                    <span className="relative z-10 whitespace-nowrap text-sm truncate opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300">
                                        {playlist.title}
                                    </span>
                                </button>
                            );
                        })}

                        {/* Create Playlist */}
                        <button
                            type="button"
                            aria-label="Create playlist"
                            onClick={handleCreatePlaylist}
                            className="relative w-full h-11 flex items-center text-white/50 hover:text-white transition-colors mt-2 active:scale-95 group/create"
                        >
                            <div className="w-full group-hover/dock:w-[70px] h-full flex-shrink-0 flex items-center justify-center z-10">
                                <RiAddLine className="text-xl group-hover/create:scale-110 transition-transform" />
                            </div>
                            <span className="whitespace-nowrap text-sm font-bold opacity-0 group-hover/dock:opacity-100 transition-opacity duration-300">
                                New Playlist
                            </span>
                        </button>
                    </nav>
                    </div>
                </div>
            </aside>
        </LazyMotion>
    );
};
export default Sidebar;
