import useStore from '../store/useStore';

/**
 * @typedef {Object} Playlist
 * @property {string} id
 * @property {string} title
 * @property {string} [description]
 * @property {string} [thumbnail]
 * @property {string[]} songIds - Legacy: array of track IDs
 * @property {Object[]} songs - New: array of full track objects with metadata
 * @property {number} createdAt
 */

// Initialize from store if available
let playlists = new Map();

// Sync helper
function syncToStore() {
    const list = Array.from(playlists.values());
    useStore.getState().setPlaylists(list);
}

// Load initial
setTimeout(() => {
    const stored = useStore.getState().playlists || [];
    stored.forEach(p => playlists.set(p.id, p));
}, 0);

export function createPlaylist({ id, title, description, thumbnail, songIds, songs }) {
    const playlist = {
        id,
        title,
        description: description || "",
        thumbnail: thumbnail || "",
        songIds: songIds || [], // Legacy support
        songs: songs || [], // New format with full metadata
        createdAt: Date.now(),
    };
    playlists.set(id, playlist);
    syncToStore();
    return playlist;
}

export function getPlaylist(id) {
    return playlists.get(id) || null;
}

export function getAllPlaylists() {
    return Array.from(playlists.values());
}

/**
 * Add a song to playlist - supports both ID-only legacy format and full track objects
 * @param {string} playlistId 
 * @param {string|Object} song - Either a track ID string or full track object
 */
export function addSongToPlaylist(playlistId, song) {
    const pl = playlists.get(playlistId);
    if (!pl) return;

    // Initialize arrays if missing
    if (!pl.songIds) pl.songIds = [];
    if (!pl.songs) pl.songs = [];

    // Handle both string ID and full track object
    if (typeof song === 'string') {
        // Legacy: just an ID
        if (!pl.songIds.includes(song)) {
            pl.songIds.push(song);
            syncToStore();
        }
    } else if (song && song.id) {
        // New format: full track object
        if (!pl.songs.some(s => s.id === song.id)) {
            const trackData = {
                id: song.id,
                title: song.title || 'Unknown',
                artist: song.artist || 'Unknown',
                duration: song.duration || 0,
                thumbnail: song.thumbnail || '',
                thumbnailHigh: song.thumbnailHigh || song.thumbnail || '',
            };
            pl.songs.push(trackData);
            syncToStore();
        }
    }
}

export function removeSongFromPlaylist(playlistId, songId) {
    const pl = playlists.get(playlistId);
    if (!pl) return;

    // Remove from both arrays for backward compat
    if (pl.songIds) {
        pl.songIds = pl.songIds.filter(id => id !== songId);
    }
    if (pl.songs) {
        pl.songs = pl.songs.filter(s => s.id !== songId);
    }
    syncToStore();
}

export function deletePlaylist(playlistId) {
    playlists.delete(playlistId);
    syncToStore();
}
