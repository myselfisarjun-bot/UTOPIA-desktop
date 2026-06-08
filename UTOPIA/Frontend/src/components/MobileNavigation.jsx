import {
    RiCompass3Line,
    RiHeart3Line,
    RiHome5Line,
    RiMore2Line,
    RiMusic2Line,
    RiPlayListLine,
    RiPulseLine,
    RiSettings4Line,
    RiTimeLine,
} from 'react-icons/ri';
import { useState } from 'react';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const MobileNavigation = () => {
    const [isMoreOpen, setIsMoreOpen] = useState(false);
    const { currentView, setCurrentView, setShowQueue } = useStore(useShallow(state => ({
        currentView: state.currentView,
        setCurrentView: state.setCurrentView,
        setShowQueue: state.setShowQueue,
    })));

    const primaryItems = [
        { icon: RiHome5Line, label: 'Home', path: 'home' },
        { icon: RiCompass3Line, label: 'Explore', path: 'explore' },
        { icon: RiPulseLine, label: 'Smart', ariaLabel: 'Smart Mix', path: 'smart-mix' },
        { icon: RiMusic2Line, label: 'Local', path: 'local' },
        { icon: RiPlayListLine, label: 'Queue', path: 'queue', action: () => {
            setShowQueue(true);
            setCurrentView('queue');
        } },
    ];

    const secondaryItems = [
        { icon: RiPlayListLine, label: 'Library', path: 'library' },
        { icon: RiHeart3Line, label: 'Liked', path: 'favorites' },
        { icon: RiTimeLine, label: 'Recent', path: 'recent' },
        { icon: RiSettings4Line, label: 'Settings', path: 'settings' },
    ];

    const navigateToItem = (item) => {
        if (item.action) {
            item.action();
        } else {
            setCurrentView(item.path);
        }
        setIsMoreOpen(false);
    };

    const isItemActive = (item) => currentView === item.path || currentView?.startsWith(`${item.path}/`);
    const isSecondaryActive = secondaryItems.some(isItemActive);

    return (
        <nav className="relative z-[2000] md:hidden flex-shrink-0 border-t border-white/10 bg-black/95 backdrop-blur-xl px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
            {isMoreOpen && (
                <div
                    role="menu"
                    aria-label="More navigation"
                    className="fixed left-2 right-2 bottom-[calc(13rem+env(safe-area-inset-bottom))] z-[2200] grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-[#121212] p-2 shadow-2xl"
                >
                    {secondaryItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = isItemActive(item);

                        return (
                            <button
                                key={item.path}
                                type="button"
                                role="menuitem"
                                aria-label={item.ariaLabel || item.label}
                                aria-current={isActive ? 'page' : undefined}
                                onClick={() => navigateToItem(item)}
                                className={`min-h-11 rounded-xl px-3 flex items-center gap-3 text-sm font-bold transition-colors ${isActive
                                    ? 'bg-white text-black'
                                    : 'text-white/70 hover:text-white hover:bg-white/10'
                                    }`}
                            >
                                <Icon className="text-xl flex-shrink-0" />
                                <span className="truncate">{item.label}</span>
                            </button>
                        );
                    })}
                </div>
            )}

            <div className="grid grid-cols-6 gap-1">
                {primaryItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = isItemActive(item);

                    return (
                        <button
                            key={item.path}
                            type="button"
                            aria-label={item.ariaLabel || item.label}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => navigateToItem(item)}
                            className={`min-w-0 h-14 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors active:scale-95 ${isActive
                                ? 'bg-white text-black'
                                : 'text-white/55 hover:text-white hover:bg-white/10'
                                }`}
                        >
                            <Icon className="text-xl" />
                            <span className="leading-none">{item.label}</span>
                        </button>
                    );
                })}
                <button
                    type="button"
                    aria-label="More navigation"
                    aria-expanded={isMoreOpen}
                    aria-haspopup="menu"
                    onClick={() => setIsMoreOpen((open) => !open)}
                    className={`min-w-0 h-14 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors active:scale-95 ${isMoreOpen || isSecondaryActive
                        ? 'bg-white text-black'
                        : 'text-white/55 hover:text-white hover:bg-white/10'
                        }`}
                >
                    <RiMore2Line className="text-xl" />
                    <span className="leading-none">More</span>
                </button>
            </div>
        </nav>
    );
};

export default MobileNavigation;
