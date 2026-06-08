import { useEffect, useMemo, useState } from 'react';
import {
    FiCheck,
    FiClock,
    FiEdit3,
    FiGlobe,
    FiHeart,
    FiList,
    FiMusic,
    FiShield,
    FiX,
} from 'react-icons/fi';
import { sanitizeHTML } from '../utils/sanitizer';
import useStore from '../store/useStore';
import { useShallow } from 'zustand/react/shallow';

const profilePrivacyDefaults = {
    publicProfile: false,
    showListeningActivity: false,
    showTopStats: true,
    showPublicPlaylists: true,
    allowProfileDiscovery: false,
};

const getTrackDuration = (track) => {
    const duration = Number(track?.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
};

const getPlaylistTrackCount = (playlist) => {
    const songs = Array.isArray(playlist?.songs) ? playlist.songs.length : 0;
    const songIds = Array.isArray(playlist?.songIds) ? playlist.songIds.length : 0;
    return Math.max(songs, songIds);
};

const cleanProfileText = (value, maxLength) => (
    sanitizeHTML(String(value || ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLength)
);

const normalizeHandle = (value) => {
    const normalized = cleanProfileText(value, 40)
        .replace(/^@+/, '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');

    return normalized || 'utopia-listener';
};

const formatCount = (value) => new Intl.NumberFormat('en-US').format(value || 0);

const formatMinutes = (seconds) => {
    const minutes = Math.round((seconds || 0) / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
};

const StatCard = ({ icon: Icon, label, value, detail }) => (
    <div className="rounded-2xl bg-white/[0.045] border border-white/10 p-4 min-h-[118px]">
        <div className="flex items-center gap-3 mb-5">
            <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                <Icon className="text-base" />
            </div>
            <span className="text-[10px] uppercase tracking-[0.2em] text-white/40 font-black truncate">{label}</span>
        </div>
        <div className="text-3xl font-black text-white tracking-tight">{value}</div>
        <div className="text-xs text-white/45 font-medium mt-1 truncate">{detail}</div>
    </div>
);

const ToggleRow = ({ icon: Icon, label, enabled, onToggle }) => (
    <button
        type="button"
        aria-pressed={enabled}
        onClick={onToggle}
        className="w-full flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left hover:bg-white/[0.07] transition-colors"
    >
        <div className="w-full flex items-center gap-4 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center flex-shrink-0">
                <Icon className="text-lg" />
            </div>
            <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-white leading-tight break-words">{label}</div>
            </div>
        </div>
        <div className={`w-12 h-7 rounded-full p-1 flex items-center self-end sm:self-auto flex-shrink-0 transition-colors ${enabled ? 'bg-white' : 'bg-white/10'}`}>
            <div className={`w-5 h-5 rounded-full transition-transform ${enabled ? 'translate-x-5 bg-black' : 'translate-x-0 bg-white'}`} />
        </div>
    </button>
);

const Profile = () => {
    const {
        userProfile,
        updateUserProfile,
        updateProfilePrivacy,
        favorites,
        recentlyPlayed,
        playlists,
        showToast,
    } = useStore(useShallow(state => ({
        userProfile: state.userProfile,
        updateUserProfile: state.updateUserProfile,
        updateProfilePrivacy: state.updateProfilePrivacy,
        favorites: state.favorites,
        recentlyPlayed: state.recentlyPlayed,
        playlists: state.playlists,
        showToast: state.showToast,
    })));

    const profile = {
        displayName: 'Utopia Listener',
        handle: 'utopia-listener',
        bio: 'Building a private music universe on this device.',
        ...userProfile,
    };
    const privacy = { ...profilePrivacyDefaults, ...(profile.privacy || {}) };

    const [isEditing, setIsEditing] = useState(false);
    const [form, setForm] = useState({
        displayName: profile.displayName,
        handle: profile.handle,
        bio: profile.bio,
    });
    const [formError, setFormError] = useState('');

    useEffect(() => {
        if (isEditing) return;
        setForm({
            displayName: profile.displayName,
            handle: profile.handle,
            bio: profile.bio,
        });
    }, [isEditing, profile.displayName, profile.handle, profile.bio]);

    const profileData = useMemo(() => {
        const validRecent = recentlyPlayed.filter((track) => track?.id && track?.title);
        const recentSeconds = validRecent.reduce((sum, track) => sum + getTrackDuration(track), 0);
        const ownedPlaylistTracks = playlists.reduce((sum, playlist) => sum + getPlaylistTrackCount(playlist), 0);

        return {
            stats: {
                favorites: favorites.length,
                recent: validRecent.length,
                playlists: playlists.length,
                recentSeconds,
                ownedPlaylistTracks,
            },
        };
    }, [favorites, recentlyPlayed, playlists]);

    const initials = cleanProfileText(profile.displayName, 60)
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join('') || 'U';

    const handleCancelEdit = () => {
        setForm({
            displayName: profile.displayName,
            handle: profile.handle,
            bio: profile.bio,
        });
        setIsEditing(false);
        setFormError('');
    };

    const handleFormChange = (field, value) => {
        setForm((current) => ({ ...current, [field]: value }));
        if (formError) setFormError('');
    };

    const handleSave = (event) => {
        event?.preventDefault();
        const displayName = cleanProfileText(form.displayName, 80);
        const nextProfile = {
            displayName,
            handle: normalizeHandle(form.handle),
            bio: cleanProfileText(form.bio, 180),
        };

        if (!nextProfile.displayName) {
            setFormError('Display name is required.');
            return;
        }

        updateUserProfile(nextProfile);
        setIsEditing(false);
        setFormError('');
        showToast('Profile updated', 'success');
    };

    return (
        <div className="min-h-full w-full max-w-5xl mx-auto px-4 sm:px-8 pb-40 animate-fade-in">
            <section className="pt-8 pb-8 border-b border-white/10">
                <div className="flex flex-col md:flex-row gap-6 md:items-end md:justify-between">
                    <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-end min-w-0">
                        <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl bg-white text-black flex items-center justify-center shadow-[0_0_44px_rgba(255,255,255,0.16)] flex-shrink-0">
                            <span className="text-5xl font-black tracking-tight">{initials}</span>
                        </div>

                        <div className="min-w-0 text-center sm:text-left">
                            <div className="inline-flex items-center gap-2 mb-3 px-3 py-1 rounded-full bg-white/10 text-white/55 text-[10px] font-black uppercase tracking-[0.18em]">
                                <FiMusic className="text-xs" />
                                Local Profile
                            </div>
                            <h1 className="text-4xl sm:text-5xl font-black text-white tracking-tight leading-none break-words">{profile.displayName}</h1>
                            <div className="mt-3 text-sm text-white/50 font-bold">@{profile.handle || 'utopia-listener'}</div>
                            <p className="mt-4 max-w-xl text-base text-white/65 font-medium leading-relaxed">{profile.bio}</p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setIsEditing(true)}
                        className="h-11 px-5 rounded-full bg-white text-black font-black text-sm flex items-center justify-center gap-2 hover:scale-105 active:scale-95 transition-transform flex-shrink-0"
                    >
                        <FiEdit3 />
                        Edit
                    </button>
                </div>
            </section>

            {isEditing && (
                <section className="py-8 border-b border-white/10">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 sm:p-6">
                        <div className="flex items-center justify-between gap-4 mb-5">
                            <div>
                                <h2 className="text-xl font-black text-white">Edit Identity</h2>
                                <p className="text-sm text-white/45 font-medium">Saved locally with your library data.</p>
                            </div>
                            <button
                                type="button"
                                aria-label="Close profile editor"
                                onClick={handleCancelEdit}
                                className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center hover:bg-white/20"
                            >
                                <FiX />
                            </button>
                        </div>

                        <form
                            onSubmit={handleSave}
                            onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                    event.preventDefault();
                                    handleCancelEdit();
                                }
                            }}
                        >
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="block">
                                    <label htmlFor="profile-display-name" className="block text-xs font-black text-white/40 uppercase tracking-[0.2em] mb-2">Display Name</label>
                                    <input
                                        id="profile-display-name"
                                        value={form.displayName}
                                        onChange={(event) => handleFormChange('displayName', event.target.value)}
                                        aria-invalid={Boolean(formError)}
                                        aria-describedby={formError ? 'profile-display-name-error' : undefined}
                                        className="w-full h-12 rounded-xl bg-black/30 border border-white/10 px-4 text-white outline-none focus:border-white/40"
                                        maxLength={80}
                                    />
                                </div>
                                <div className="block">
                                    <label htmlFor="profile-handle" className="block text-xs font-black text-white/40 uppercase tracking-[0.2em] mb-2">Handle</label>
                                    <input
                                        id="profile-handle"
                                        value={form.handle}
                                        onChange={(event) => handleFormChange('handle', event.target.value)}
                                        className="w-full h-12 rounded-xl bg-black/30 border border-white/10 px-4 text-white outline-none focus:border-white/40"
                                        maxLength={40}
                                    />
                                </div>
                                <div className="block md:col-span-2">
                                    <label htmlFor="profile-bio" className="block text-xs font-black text-white/40 uppercase tracking-[0.2em] mb-2">Bio</label>
                                    <textarea
                                        id="profile-bio"
                                        value={form.bio}
                                        onChange={(event) => handleFormChange('bio', event.target.value)}
                                        className="w-full min-h-[96px] rounded-xl bg-black/30 border border-white/10 px-4 py-3 text-white outline-none focus:border-white/40 resize-none"
                                        maxLength={180}
                                    />
                                </div>
                            </div>

                            {formError && (
                                <div id="profile-display-name-error" role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-300">
                                    {formError}
                                </div>
                            )}

                            <div className="mt-5 flex flex-col sm:flex-row gap-3 sm:justify-end">
                                <button
                                    type="button"
                                    onClick={handleCancelEdit}
                                    className="h-11 px-5 rounded-full bg-white/10 text-white font-bold hover:bg-white/15"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="h-11 px-5 rounded-full bg-white text-black font-black flex items-center justify-center gap-2 hover:scale-105 active:scale-95 transition-transform"
                                >
                                    <FiCheck />
                                    Save Profile
                                </button>
                            </div>
                        </form>
                    </div>
                </section>
            )}

            <section className="py-8 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <StatCard icon={FiHeart} label="Saved" value={formatCount(profileData.stats.favorites)} detail="Favorite tracks" />
                <StatCard icon={FiList} label="Playlists" value={formatCount(profileData.stats.playlists)} detail={`${formatCount(profileData.stats.ownedPlaylistTracks)} curated tracks`} />
                <StatCard icon={FiClock} label="Recent" value={formatCount(profileData.stats.recent)} detail="Local listening trail" />
                <StatCard icon={FiMusic} label="Time" value={formatMinutes(profileData.stats.recentSeconds)} detail="Recent duration" />
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5 sm:p-6">
                <div className="flex items-center gap-3 mb-5">
                    <div className="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center border border-white/10">
                        <FiShield className="text-base" />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-white tracking-wide">Privacy</h2>
                    </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <ToggleRow
                        icon={FiGlobe}
                        label="Public Profile"
                        enabled={privacy.publicProfile}
                        onToggle={() => updateProfilePrivacy({ publicProfile: !privacy.publicProfile })}
                    />
                    <ToggleRow
                        icon={FiClock}
                        label="Listening Activity"
                        enabled={privacy.showListeningActivity}
                        onToggle={() => updateProfilePrivacy({ showListeningActivity: !privacy.showListeningActivity })}
                    />
                </div>
            </section>
        </div>
    );
};

export default Profile;
