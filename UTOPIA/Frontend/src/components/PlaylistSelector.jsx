import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FiPlus, FiList, FiX } from 'react-icons/fi';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const PlaylistSelector = ({ track, onClose }) => {
    const { playlists, addTrackToPlaylist, createPlaylist, showToast } = useStore(useShallow(state => ({
        playlists: state.playlists,
        addTrackToPlaylist: state.addTrackToPlaylist,
        createPlaylist: state.createPlaylist,
        showToast: state.showToast,
    })));
    const dialogRef = useRef(null);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        dialogRef.current?.querySelector('button:not([aria-hidden="true"])')?.focus();

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const handleCreateAndAdd = () => {
        if (!track?.id) {
            showToast('Cannot add this item to a playlist.', 'error');
            return;
        }

        const newPlaylist = createPlaylist(`New Playlist ${playlists.length + 1}`);
        if (!newPlaylist?.id) {
            showToast('Could not create playlist.', 'error');
            return;
        }

        addTrackToPlaylist(track, newPlaylist.id);
        onClose();
    };

    return createPortal(
        <>
            <button
                type="button"
                aria-hidden="true"
                tabIndex={-1}
                className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm animate-fade-in cursor-default"
                onClick={onClose}
            />
            <dialog ref={dialogRef} open aria-modal="true" aria-label="Add to playlist" className="fixed inset-4 z-[101] m-auto p-0 w-[calc(100%-2rem)] max-w-md max-h-[calc(100vh-2rem)] glass-panel border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.5)] flex flex-col rounded-2xl overflow-hidden text-inherit">
                <div className="p-5 border-b border-white/5 flex items-center justify-between bg-white/5">
                    <span className="flex items-center gap-3 text-white font-bold text-lg">
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-black shadow-[0_0_15px_rgba(255,255,255,0.5)]">
                            <FiList size={16} />
                        </div>
                        Add to Playlist
                    </span>
                    <button
                        type="button"
                        aria-label="Close playlist selector"
                        onClick={onClose}
                        className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-white/10 text-gray-400 hover:text-white transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1)"
                    >
                        <FiX size={20} />
                    </button>
                </div>

                <div className="p-2 space-y-2">
                    <div className="px-4 py-2 text-xs font-bold text-gray-400 uppercase tracking-wider">
                        Select a collection
                    </div>

                    <div className="max-h-64 overflow-y-auto space-y-1 scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent pr-1 px-2">
                        {playlists.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-8 text-gray-400">
                                <FiList className="text-3xl mb-2 opacity-30" />
                                <p className="text-sm">No playlists found.</p>
                            </div>
                        ) : (
                            playlists.map(playlist => (
                                <button
                                    type="button"
                                    key={playlist.id}
                                    onClick={() => {
                                        addTrackToPlaylist(track, playlist.id);
                                        onClose();
                                    }}
                                    className="w-full text-left px-4 py-3 rounded-xl flex items-center gap-3 hover:bg-white/10 group transition-all duration-[300ms] cubic-bezier(0.16, 1, 0.3, 1)"
                                >
                                    <div className="w-10 h-10 rounded-lg bg-white/5 flex items-center justify-center group-hover:bg-white group-hover:text-black transition-colors text-white/50">
                                        <FiList />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-sm font-bold text-white group-hover:text-white transition-colors truncate">{playlist.title}</div>
                                        <div className="text-[13px] font-medium font-['Outfit'] text-[#b3b3b3] tabular-nums">{playlist.songs?.length || playlist.songIds?.length || 0} tracks</div>
                                    </div>
                                </button>
                            ))
                        )}
                    </div>

                    <div className="p-2 mt-2 pt-4 border-t border-white/5">
                        <button
                            type="button"
                            onClick={handleCreateAndAdd}
                            className="w-full py-3 px-4 rounded-xl bg-white/5 hover:bg-white hover:text-black text-white font-bold transition-all duration-[400ms] cubic-bezier(0.16, 1, 0.3, 1) flex items-center justify-center gap-2 border border-white/5 hover:border-white shadow-[0_0_10px_rgba(255,255,255,0.1)] hover:shadow-[0_0_20px_rgba(255,255,255,0.4)] group active:scale-95"
                        >
                            <FiPlus className="group-hover:scale-110 transition-transform duration-[400ms]" />
                            Create New Playlist
                        </button>
                    </div>
                </div>
            </dialog>
        </>,
        document.body
    );
};

export default PlaylistSelector;
