import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { FiX, FiPlus } from 'react-icons/fi';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const normalizePlaylistTitleForCompare = (value) => (
    String(value || '').replace(/\s+/g, ' ').trim().toLowerCase()
);

const CreatePlaylistModal = () => {
    const {
        isCreatePlaylistModalOpen,
        setCreatePlaylistModalOpen,
        createPlaylist,
        setCurrentView,
        playlists
    } = useStore(useShallow(state => ({
        isCreatePlaylistModalOpen: state.isCreatePlaylistModalOpen,
        setCreatePlaylistModalOpen: state.setCreatePlaylistModalOpen,
        createPlaylist: state.createPlaylist,
        setCurrentView: state.setCurrentView,
        playlists: state.playlists,
    })));

    const [title, setTitle] = useState('');
    const [formError, setFormError] = useState('');
    const dialogRef = useRef(null);
    const inputRef = useRef(null);

    const handleClose = useCallback(() => {
        setTitle('');
        setFormError('');
        setCreatePlaylistModalOpen(false);
    }, [setCreatePlaylistModalOpen]);

    useLayoutEffect(() => {
        if (!isCreatePlaylistModalOpen) return undefined;

        const dialog = dialogRef.current;
        if (!dialog) return undefined;

        const handleCancel = (event) => {
            event.preventDefault();
            handleClose();
        };

        if (!dialog.open) {
            dialog.showModal();
        }
        inputRef.current?.focus();

        dialog.addEventListener('cancel', handleCancel);

        return () => {
            dialog.removeEventListener('cancel', handleCancel);
            if (dialog.open) {
                dialog.close();
            }
        };
    }, [handleClose, isCreatePlaylistModalOpen]);

    if (!isCreatePlaylistModalOpen) return null;

    const handleSubmit = (e) => {
        e.preventDefault();
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            setFormError('Playlist title is required.');
            return;
        }

        const titleExists = playlists.some((playlist) => (
            normalizePlaylistTitleForCompare(playlist?.title) === normalizePlaylistTitleForCompare(trimmedTitle)
        ));
        if (titleExists) {
            setFormError('A playlist with this title already exists.');
            return;
        }

        const newPlaylist = createPlaylist(trimmedTitle);
        setTitle('');
        setFormError('');
        setCreatePlaylistModalOpen(false);
        if (newPlaylist) {
            setCurrentView(`playlist/${newPlaylist.id}`);
        }
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby="create-playlist-title"
            className="fixed inset-0 z-[2000] m-0 h-full max-h-none w-full max-w-none bg-transparent p-4 text-left [display:grid] place-items-center backdrop:bg-black/80 backdrop:backdrop-blur-md animate-in fade-in duration-300"
        >
            <button
                type="button"
                aria-hidden="true"
                tabIndex={-1}
                onClick={handleClose}
                className="absolute inset-0 h-full w-full cursor-default bg-transparent"
            />
            <div
                className="relative z-10 w-full max-w-md bg-[#121212] border border-white/10 rounded-2xl p-8 shadow-2xl scale-in-center overflow-hidden"
            >
                {/* Background Glow */}
                <div className="absolute -top-24 -right-24 w-48 h-48 bg-white/5 blur-[100px] rounded-full"></div>

                <div className="flex justify-between items-center mb-8 relative z-10">
                    <h2 id="create-playlist-title" className="text-2xl font-black text-white tracking-tighter">New Playlist</h2>
                    <button
                        type="button"
                        aria-label="Close create playlist dialog"
                        onClick={handleClose}
                        className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
                    >
                        <FiX size={24} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="relative z-10">
                    <div className="mb-8">
                        <label htmlFor="create-playlist-title-input" className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-3">
                            Playlist Title
                        </label>
                        <input
                            ref={inputRef}
                            id="create-playlist-title-input"
                            type="text"
                            value={title}
                            onChange={(e) => {
                                setTitle(e.target.value);
                                if (formError) setFormError('');
                            }}
                            placeholder="My Awesome Mix"
                            maxLength={80}
                            aria-invalid={Boolean(formError)}
                            aria-describedby={formError ? 'create-playlist-title-error' : undefined}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-4 text-white focus:outline-none focus:border-white transition-all text-lg font-medium placeholder:text-white/10"
                        />
                        {formError && (
                            <p id="create-playlist-title-error" role="alert" className="mt-3 text-sm font-bold text-red-300">
                                {formError}
                            </p>
                        )}
                    </div>

                    <div className="flex gap-4">
                        <button
                            type="button"
                            onClick={handleClose}
                            className="flex-1 py-4 rounded-xl text-white font-bold text-sm tracking-wide hover:bg-white/5 transition-all"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={!title.trim()}
                            className="flex-1 bg-white text-black py-4 rounded-xl font-black text-sm tracking-wider hover:scale-[1.02] active:scale-95 transition-all shadow-[0_0_20px_rgba(255,255,255,0.1)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                        >
                            <FiPlus size={18} />
                            Create
                        </button>
                    </div>
                </form>
            </div>
        </dialog>
    );
};

export default CreatePlaylistModal;
