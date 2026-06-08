/**
 * UTOPIA Recommendation Engine
 * 
 * PERFORMANCE NOTE:
 * The getSimilarSongs and getNextRecommendedSong functions perform O(n) iteration
 * over all songs, computing similarity for each. With large libraries (1000+ tracks),
 * this can block the main thread.
 * 
 * CURRENT MITIGATIONS:
 * - Recommendations only computed on track end (low frequency)
 * - Results limited to 50 candidates
 * - tryRecommendation checks local profiles first before API call
 * 
 * Future enhancement: Move to Web Worker
 * - Create recommendation.worker.js
 * - Transfer songProfiles and explorationPool via postMessage
 * - Compute similarity in background thread
 * - Return results asynchronously
 * - Update main thread via callback
 */

import { RECOMMENDATION_ENGINE_ENABLED as MASTER_SWITCH, RECOMMENDATION_CONSTANTS } from '../config/recommendationConfig.js';
import { getNewReleases, getRelatedVideos, getTrendingVideos } from '../utils/api.js';

// Configuration state (injected from App.jsx to avoid circular dependency)
let isEngineConfigEnabled = true;

export const setEngineConfig = ({ enabled }) => {
    isEngineConfigEnabled = enabled;
};

const isEnabled = () => MASTER_SWITCH && isEngineConfigEnabled;

const {
    COMPLETE_THRESHOLD,
    SKIP_THRESHOLD,
    META_WEIGHT,
    BEHAVIOR_WEIGHT,
    RANKING_WEIGHTS,
    SOURCE_QUOTAS,
    DIVERSITY,
    LIMITS,
    STORAGE_KEY_PROFILES,
    STORAGE_KEY_PREFS,
    STORAGE_KEY_HISTORY
} = RECOMMENDATION_CONSTANTS;

// Additional storage keys for new data structures
const STORAGE_KEY_EXPLORATION = 'utopia_rec_exploration';
const STORAGE_KEY_ARTIST_SCORES = 'utopia_rec_artists';
const STORAGE_KEY_SESSION = 'utopia_rec_session';
const STORAGE_KEY_CO_LISTEN = 'utopia_rec_co_listen';

const DEFAULT_RANKING_WEIGHTS = {
    coListen: 1.4,
    metadata: 0.75,
    preference: 0.08,
    artistAffinity: 0.04,
    exploration: 0.18,
    freshness: 0.12,
    multiSeed: 0.2,
};

const rankingWeights = { ...DEFAULT_RANKING_WEIGHTS, ...(RANKING_WEIGHTS || {}) };
const diversityConfig = { maxPerArtist: 3, upNextMaxPerArtist: 2, ...(DIVERSITY || {}) };
const sourceQuotas = { dailyMixExplorationRatio: 0.2, smartMixExplorationRatio: 0.15, ...(SOURCE_QUOTAS || {}) };
const engineLimits = {
    maxCoListenTargetsPerTrack: 50,
    maxCoListenSources: 1000,
    maxDiagnostics: 50,
    ...(LIMITS || {}),
};

// Decay half-lives in days
const DECAY_HALFLIFE = {
    playCount: 60,
    completeCount: 30,
    skipCount: 30,
    instantSkip: 14,
    replay: 7,
    searchIntent: 14,
    queueAdd: 7,
};

// Keep above the duration-only score so close runtime alone does not imply relevance.
const MIN_METADATA_SIMILARITY_FOR_SIMILAR_SONG = 0.12;
const MIN_UP_NEXT_METADATA_FOR_PREFERENCE_BOOST = 0.15;

/**
 * @typedef {Object} SongProfile
 * @property {string} songId
 * @property {string} title
 * @property {string} artist
 * @property {string} [album]
 * @property {number} [duration] // seconds
 * @property {string} [thumbnail]
 * @property {string} [thumbnailHigh]
 * @property {Array<{url: string, width?: number, height?: number}>} [thumbnails] // Full thumbnail array
 * @property {string} [genre]
 * @property {number} [year]
 * @property {string} sourceType // "YouTube" | "LocalFile" | "Podcast"
 * @property {string} [filePath] // local path or stream URL
 */

/**
 * @typedef {Object} SongPreference
 * @property {string} songId
 * @property {number} playCount
 * @property {number} completeCount
 * @property {number} skipCount
 * @property {number} instantSkipCount
 * @property {number} replayCount
 * @property {number} explicitLike // 0 or 1
 * @property {number} explicitDislike // 0 or 1
 * @property {number} playlistAddCount
 * @property {number} queueAddCount
 * @property {number} searchIntentCount
 * @property {number} lastPlayedAt
 * @property {number} lastUpdatedAt
 */

/**
 * @typedef {Object} ExplorationTrack
 * @property {SongProfile} profile
 * @property {number} playCount
 * @property {number} addedAt
 */

/**
 * @typedef {Object} ArtistScore
 * @property {string} artist
 * @property {number} score
 * @property {number} lastUpdatedAt
 */

/**
 * @typedef {Object} SessionData
 * @property {number} startedAt
 * @property {Array<{songId: string, timestamp: number}>} tracks
 * @property {string|null} dominantArtist
 */

// ==================== DATA STORES ====================
const songProfiles = new Map();       // songId -> SongProfile (graduated tracks + local)
const songPreferences = new Map();    // songId -> SongPreference
const explorationPool = new Map();    // songId -> ExplorationTrack (YouTube primed, not graduated)
const artistScores = new Map();       // artist -> ArtistScore
const coListenGraph = new Map();      // sourceSongId -> Map(targetSongId -> edge)
let playHistory = [];                 // [{ songId, playedAt }]

let currentPlaySession = null;        // { songId, startedAt, duration }
let sessionData = null;               // SessionData

// Performance caches
const metadataCache = new Map();      // "id1:id2" -> similarityScore (0-1)

// Smart Mix caching
let smartMixCache = {
    ids: [],
    seedArtists: [],
    seedCount: 0,
    generatedAt: 0,
};
const SMART_MIX_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
let hasHydrated = false;
let asyncMutationGeneration = 0;

/**
 * Filter non-music content while preserving podcasts.
 * Same logic as backend for frontend-side safety.
 */
function isLikelyMusicOrPodcast(track) {
    if (!track) return false;

    const title = (track.title || "").toLowerCase();
    const artist = (track.artist || "").toLowerCase();
    const description = (track.description || "").toLowerCase();

    // 1. POSITIVE SIGNALS
    const isTopicChannel = artist.includes("- topic");
    const isVevo = artist.includes("vevo");
    const musicExplicit = title.includes("music video") || title.includes("official audio") || title.includes("official video");

    if (isTopicChannel || isVevo || musicExplicit) return true;

    // 2. NEGATIVE SIGNALS
    const blacklistedTerms = [
        "prank", "funny", "challenge", "vlog", "blog", "reaction",
        "gaming", "gameplay", "walkthrough", "tutorial", "unboxing",
        "review", "rant", "conspiracy", "news", "politics", "podcast", "episode", "interview"
    ];

    const hasBlacklistedTerm = blacklistedTerms.some(term =>
        title.includes(term) || description.includes(term)
    );

    if (hasBlacklistedTerm) {
        if (title.includes("song") || title.includes("remix") || title.includes("cover") || title.includes("lyrics")) {
            return true;
        }
        return false;
    }

    // 3. DURATION
    if (track.duration > 10800) {
        const isLikelyMusicArchive = title.includes("mix") || title.includes("full album") || title.includes("compilation") || title.includes("ost");
        if (!isLikelyMusicArchive) return false;
    }

    return true;
}

// Export for external access
export { songProfiles, songPreferences, explorationPool, artistScores, metadataCache, coListenGraph, playHistory };

function normalizeDuration(duration) {
    if (typeof duration === 'number' && Number.isFinite(duration)) return duration;
    if (typeof duration !== 'string') return 0;

    const parts = duration.split(':').map(part => Number.parseInt(part, 10));
    if (parts.some(part => Number.isNaN(part))) return 0;
    return parts.reduce((total, part) => total * 60 + part, 0);
}

function normalizeSongProfile(track) {
    if (!track || (!track.id && !track.videoId && !track.songId)) return null;

    const thumbnailsArray = track.thumbnails || [];
    const thumbnailFromArray = thumbnailsArray[0]?.url || "";
    const thumbnailHighFromArray = thumbnailsArray[thumbnailsArray.length - 1]?.url || thumbnailFromArray;
    const id = track.songId || track.id || track.videoId;

    return {
        songId: id,
        title: track.title || "",
        artist: track.artist || track.channelTitle || track.author || "",
        album: track.album || "",
        duration: normalizeDuration(track.duration || track.lengthSeconds || 0),
        thumbnail: track.thumbnail || thumbnailFromArray,
        thumbnailHigh: track.thumbnailHigh || track.thumbnail || thumbnailHighFromArray,
        thumbnails: thumbnailsArray,
        genre: track.genre || "",
        year: track.year || undefined,
        sourceType: track.sourceType || (track.isLocal ? "LocalFile" : "YouTube"),
        filePath: track.filePath || track.url || "",
    };
}

function ensureHydrated() {
    if (hasHydrated) return;
    hydrateFromStorage();
    hasHydrated = true;
}

function parseStoredJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch (err) {
        console.warn(`Recommendation hydration skipped invalid ${key}:`, err);
        return fallback;
    }
}

function parseStoredArray(key) {
    const value = parseStoredJson(key, []);
    return Array.isArray(value) ? value : [];
}

function parseStoredObject(key) {
    const value = parseStoredJson(key, null);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function getProfile(songId) {
    return songProfiles.get(songId) || explorationPool.get(songId)?.profile || null;
}

function isBlocked(songId) {
    const pref = songPreferences.get(songId);
    return Boolean(pref?.explicitDislike || pref?.notInterestedCount > 0);
}

function profileToTrack(profile, extra = {}) {
    return {
        id: profile.songId,
        title: profile.title,
        artist: profile.artist,
        thumbnail: profile.thumbnail || profile.thumbnails?.[0]?.url || '',
        thumbnailHigh: profile.thumbnailHigh || profile.thumbnail || profile.thumbnails?.[profile.thumbnails.length - 1]?.url || '',
        duration: profile.duration || 0,
        channelTitle: profile.artist,
        sourceType: profile.sourceType,
        thumbnails: profile.thumbnails || (profile.thumbnail ? [{ url: profile.thumbnail }] : []),
        ...extra,
    };
}

function stableStringHash(value) {
    const text = String(value || '');
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function stableTieBreak(id, salt = '') {
    return stableStringHash(`${salt}:${id}`) / 0xffffffff;
}

function sortCandidatesStable(candidates, salt = 'utopia') {
    return candidates.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const tieA = stableTieBreak(a.id, salt);
        const tieB = stableTieBreak(b.id, salt);
        if (tieB !== tieA) return tieB - tieA;
        return a.id.localeCompare(b.id);
    });
}

function normalizeIdentityText(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function normalizeArtistIdentity(artist) {
    return normalizeIdentityText(String(artist || '')
        .replace(/\s*-\s*topic$/i, '')
        .replace(/\bvevo\b/ig, ''));
}

function stripCommonTitleQualifiers(title) {
    const qualifierPattern = `(?:${[
        'official',
        'audio',
        'video',
        'lyric',
        'lyrics',
        'remaster(?:ed)?',
        'radio edit',
        'single version',
        'hq',
        'hd',
        '4k',
        'hq audio(?:\\s+\\d+kbps)?',
        '\\d+kbps',
        '\\d+\\s*(?:inch\\s*)?mix',
        'extended(?:\\s+mix)?',
        'club\\s+mix',
        'original\\s+mix',
        'traducida(?:\\s+al\\s+espa(?:ñ|n)ol)?',
        'sub(?:titulado)?\\s+espa(?:ñ|n)ol',
        'espa(?:ñ|n)ol',
        'spanish',
    ].join('|')})`;
    return String(title || '')
        .replace(new RegExp(`\\([^)]*${qualifierPattern}[^)]*\\)`, 'ig'), ' ')
        .replace(new RegExp(`\\[[^\\]]*${qualifierPattern}[^\\]]*\\]`, 'ig'), ' ')
        .replace(new RegExp(`\\b(?:${qualifierPattern})\\b`, 'ig'), ' ');
}

function getSongIdentityKey(profile) {
    if (!profile?.title) return '';

    const strippedTitle = stripCommonTitleQualifiers(profile.title);
    const titleParts = strippedTitle
        .split(/\s+[-–—]\s+/)
        .map(part => normalizeIdentityText(part))
        .filter(Boolean);

    let artistKey = normalizeArtistIdentity(profile.artist);
    let titleKey = normalizeIdentityText(strippedTitle);

    if (titleParts.length >= 2) {
        const titleArtist = titleParts[0];
        const titleRemainder = normalizeIdentityText(titleParts.slice(1).join(' '));
        if (titleArtist && titleRemainder) {
            artistKey = titleArtist;
            titleKey = titleRemainder;
        }
    }

    if (artistKey && titleKey.startsWith(`${artistKey} `)) {
        titleKey = titleKey.slice(artistKey.length).trim();
    }

    titleKey = normalizeIdentityText(titleKey);
    if (!titleKey) return '';

    return `${artistKey || 'unknown'}::${titleKey}`;
}

function createEmptyCandidate(id, source = 'candidate') {
    return {
        id,
        score: 0,
        source,
        sourceHits: new Set([source]),
        seedIds: new Set(),
        seedHits: 0,
        reasons: [],
        metrics: {
            coListen: 0,
            metadata: 0,
            preference: 0,
            artistAffinity: 0,
            exploration: 0,
            freshness: 0,
        },
    };
}

function addReason(candidate, reason) {
    if (reason && !candidate.reasons.includes(reason)) {
        candidate.reasons.push(reason);
    }
}

function getCoListenTargets(sourceId) {
    return coListenGraph.get(sourceId) || new Map();
}

function getCoListenScore(sourceId, targetId) {
    const edge = getCoListenTargets(sourceId).get(targetId);
    if (!edge) return 0;
    const recency = getDecayedScore(edge.weight, edge.lastUpdatedAt, 30);
    return Math.min(2.5, recency);
}

function recordCoListenEdge(sourceId, targetId, strength = 1) {
    if (!sourceId || !targetId || sourceId === targetId) return;

    let targets = coListenGraph.get(sourceId);
    if (!targets) {
        targets = new Map();
        coListenGraph.set(sourceId, targets);
    }

    const edge = targets.get(targetId) || { sourceId, targetId, weight: 0, count: 0, lastUpdatedAt: Date.now() };
    edge.count += 1;
    edge.weight += strength;
    edge.lastUpdatedAt = Date.now();
    targets.set(targetId, edge);

    pruneCoListenGraph();
}

function pruneCoListenGraph() {
    if (coListenGraph.size > engineLimits.maxCoListenSources) {
        const sources = Array.from(coListenGraph.entries())
            .sort((a, b) => {
                const aLatest = Math.max(...Array.from(a[1].values()).map(edge => edge.lastUpdatedAt || 0));
                const bLatest = Math.max(...Array.from(b[1].values()).map(edge => edge.lastUpdatedAt || 0));
                return bLatest - aLatest;
            });
        coListenGraph.clear();
        sources.slice(0, engineLimits.maxCoListenSources).forEach(([sourceId, targets]) => coListenGraph.set(sourceId, targets));
    }

    for (const [sourceId, targets] of coListenGraph.entries()) {
        if (targets.size <= engineLimits.maxCoListenTargetsPerTrack) continue;
        const pruned = new Map(
            Array.from(targets.entries())
                .sort((a, b) => b[1].weight - a[1].weight || b[1].lastUpdatedAt - a[1].lastUpdatedAt)
                .slice(0, engineLimits.maxCoListenTargetsPerTrack)
        );
        coListenGraph.set(sourceId, pruned);
    }
}

// ==================== DECAY UTILITY ====================
function getDecayedScore(rawScore, lastUpdatedAt, halfLifeDays) {
    if (!lastUpdatedAt || rawScore === 0) return rawScore;
    const daysSince = (Date.now() - lastUpdatedAt) / (1000 * 60 * 60 * 24);
    const decayFactor = Math.pow(0.5, daysSince / halfLifeDays);
    return rawScore * decayFactor;
}

// ==================== PREFERENCE MANAGEMENT ====================
function getOrCreateSongPreference(songId) {
    let pref = songPreferences.get(songId);
    if (!pref) {
        pref = {
            songId,
            playCount: 0,
            completeCount: 0,
            skipCount: 0,
            instantSkipCount: 0,
            replayCount: 0,
            explicitLike: 0,
            explicitDislike: 0,
            notInterestedCount: 0,
            playlistAddCount: 0,
            queueAddCount: 0,
            searchIntentCount: 0,
            lastPlayedAt: 0,
            lastUpdatedAt: Date.now(),
        };
        songPreferences.set(songId, pref);
    }
    return pref;
}

function getEffectiveLikeScore(pref) {
    const now = Date.now();

    // Explicit signals (no decay)
    let score = (pref.explicitLike || 0) * 10;
    score -= (pref.explicitDislike || 0) * 20;
    score -= (pref.notInterestedCount || 0) * 15;

    // Hard signals with decay
    score += getDecayedScore((pref.completeCount || 0) * 2, pref.lastUpdatedAt, DECAY_HALFLIFE.completeCount);
    score -= getDecayedScore((pref.skipCount || 0) * 3, pref.lastUpdatedAt, DECAY_HALFLIFE.skipCount);
    score -= getDecayedScore((pref.instantSkipCount || 0) * 5, pref.lastUpdatedAt, DECAY_HALFLIFE.instantSkip);

    // Soft signals with decay
    score += getDecayedScore(Math.log2((pref.playCount || 0) + 1) * 0.5, pref.lastUpdatedAt, DECAY_HALFLIFE.playCount);
    score += getDecayedScore((pref.replayCount || 0) * 3, pref.lastUpdatedAt, DECAY_HALFLIFE.replay);
    score += getDecayedScore((pref.searchIntentCount || 0) * 1, pref.lastUpdatedAt, DECAY_HALFLIFE.searchIntent);
    score += getDecayedScore((pref.queueAddCount || 0) * 1, pref.lastUpdatedAt, DECAY_HALFLIFE.queueAdd);
    score += (pref.playlistAddCount || 0) * 5; // No decay for playlist adds

    return score;
}

function recomputeSongPreference(pref) {
    pref.lastUpdatedAt = Date.now();
    persistToStorage();
}

// ==================== ARTIST SCORE MANAGEMENT ====================
function getOrCreateArtistScore(artist) {
    if (!artist) return null;
    let as = artistScores.get(artist);
    if (!as) {
        as = { artist, score: 0, lastUpdatedAt: Date.now() };
        artistScores.set(artist, as);
    }
    return as;
}

function adjustArtistScore(artist, delta) {
    if (!artist) return;
    const as = getOrCreateArtistScore(artist);
    as.score += delta;
    as.lastUpdatedAt = Date.now();
    persistToStorage();
}

// ==================== SESSION MANAGEMENT ====================
const SESSION_TIMEOUT = 2 * 60 * 60 * 1000; // 2 hours

function getOrCreateSession() {
    const now = Date.now();
    if (!sessionData || (now - sessionData.startedAt > SESSION_TIMEOUT)) {
        sessionData = { startedAt: now, tracks: [], dominantArtist: null };
    }
    return sessionData;
}

function addTrackToSession(songId) {
    const session = getOrCreateSession();
    session.tracks.push({ songId, timestamp: Date.now() });

    // Compute dominant artist
    const profile = songProfiles.get(songId) || explorationPool.get(songId)?.profile;
    if (profile?.artist) {
        const artistCounts = {};
        session.tracks.forEach(t => {
            const p = songProfiles.get(t.songId) || explorationPool.get(t.songId)?.profile;
            if (p?.artist) {
                artistCounts[p.artist] = (artistCounts[p.artist] || 0) + 1;
            }
        });
        const sorted = Object.entries(artistCounts).sort((a, b) => b[1] - a[1]);
        session.dominantArtist = sorted[0]?.[0] || null;
    }

    persistToStorage();
}

export function getCurrentSession() {
    return getOrCreateSession();
}

// ==================== INITIALIZATION ====================
export function initRecommendationEngine(initialLibrary = []) {
    if (!isEnabled()) return;

    metadataCache.clear(); // Reset performance cache on init
    ensureHydrated();

    for (const track of initialLibrary) {
        registerTrack(track);
    }

    // Inject global candidates on startup (async)
    const scheduledGeneration = asyncMutationGeneration;
    setTimeout(() => {
        if (scheduledGeneration === asyncMutationGeneration) {
            injectGlobalCandidates();
        }
    }, 2000);
}

// ==================== TRACK REGISTRATION ====================
export function registerTrack(track, toExploration = false) {
    if (!isEnabled()) return;
    ensureHydrated();

    const profile = normalizeSongProfile(track);
    if (!profile) return;

    // Filter out non-music/podcast tracks from being registered
    if (!isLikelyMusicOrPodcast(profile)) {
        return;
    }

    if (toExploration && !songProfiles.has(profile.songId)) {
        // Add to exploration pool (not the main profile)
        if (!explorationPool.has(profile.songId)) {
            explorationPool.set(profile.songId, {
                profile,
                playCount: 0,
                addedAt: Date.now(),
            });
        }
    } else {
        // Add to main profiles
        songProfiles.set(profile.songId, profile);
        explorationPool.delete(profile.songId);
    }

    invalidateMetadataCacheForSong(profile.songId);
    invalidateSmartMixCache();
    persistToStorage();
}

export function registerTracks(tracks = [], toExploration = false) {
    if (!Array.isArray(tracks)) return;
    tracks.forEach(t => registerTrack(t, toExploration));
}

// ==================== GRADUATION LOGIC ====================
const GRADUATION_PLAY_THRESHOLD = 3;

function tryGraduateFromExploration(songId) {
    const exploration = explorationPool.get(songId);
    if (!exploration) return false;

    const pref = songPreferences.get(songId);
    const isLiked = pref?.explicitLike === 1;
    const playedEnough = exploration.playCount >= GRADUATION_PLAY_THRESHOLD;

    if (isLiked || playedEnough) {
        // Graduate to main profiles
        songProfiles.set(songId, exploration.profile);
        explorationPool.delete(songId);
        invalidateMetadataCacheForSong(songId);
        persistToStorage();
        return true;
    }
    return false;
}

// ==================== SIGNAL RECORDING ====================
export function recordPlayStart(songId, durationSeconds) {
    if (!isEnabled()) return;
    ensureHydrated();
    const now = Date.now();
    currentPlaySession = {
        songId,
        startedAt: now,
        duration: normalizeDuration(durationSeconds),
    };

    // Check for replay (same song < 5 min)
    const lastPlay = playHistory.find(h => h.songId === songId);
    if (lastPlay && (now - lastPlay.playedAt) < 5 * 60 * 1000) {
        const pref = getOrCreateSongPreference(songId);
        pref.replayCount += 1;
        recomputeSongPreference(pref);
    }

    addTrackToSession(songId);
}

export function recordPlayEnd(songId, listenedSeconds) {
    if (!isEnabled()) return;
    ensureHydrated();
    if (!currentPlaySession || currentPlaySession.songId !== songId) {
        return;
    }

    const duration = currentPlaySession.duration || 0;
    const listened = typeof listenedSeconds === 'number' && Number.isFinite(listenedSeconds)
        ? Math.max(0, listenedSeconds)
        : 0;
    let progress = 0;
    if (duration > 0) {
        progress = listened / duration;
    }

    const now = Date.now();
    const pref = getOrCreateSongPreference(songId);
    pref.playCount += 1;
    pref.lastPlayedAt = now;

    // Increment exploration play count
    const exploration = explorationPool.get(songId);
    if (exploration) {
        exploration.playCount += 1;
    }

    const completed = duration > 0 ? progress >= COMPLETE_THRESHOLD : listened >= 60;
    const meaningfulListen = duration > 0 ? progress >= SKIP_THRESHOLD || listened >= 30 : listened >= 30;

    if (completed) {
        pref.completeCount += 1;
    } else if (duration > 0 && progress <= 0.1 && listened >= 3) {
        // Instant skip (<10%) - Improvement C: Only penalize if listened >= 3s
        // This prevents misclicks and slow-loading tracks from affecting scores
        pref.instantSkipCount += 1;
        // Propagate negative signal to artist
        const profile = songProfiles.get(songId) || exploration?.profile;
        if (profile?.artist && !exploration) {
            adjustArtistScore(profile.artist, -0.5);
        }
    } else if (duration > 0 && progress <= SKIP_THRESHOLD && progress > 0.1) {
        // Regular skip (10-30%)
        pref.skipCount += 1;
        const profile = songProfiles.get(songId) || exploration?.profile;
        if (profile?.artist && !exploration) {
            adjustArtistScore(profile.artist, -0.3);
        }
    }

    recomputeSongPreference(pref);
    currentPlaySession = null;

    const previousPlay = playHistory[0];
    if (previousPlay?.songId && previousPlay.songId !== songId && meaningfulListen) {
        recordCoListenEdge(previousPlay.songId, songId, completed ? 1.5 : 0.8);
    }

    // Track history (anti-repeat)
    playHistory.unshift({ songId, playedAt: now });
    if (playHistory.length > 100) playHistory.length = 100;

    // Try to graduate from exploration
    tryGraduateFromExploration(songId);
    invalidateSmartMixCache();

    persistToStorage();

    // Prime related candidates to exploration pool in the renderer only.
    if (typeof window !== 'undefined') {
        primeRelatedCandidates(songId);
    }
}

export function recordExplicitLike(songId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.explicitLike = 1;
    pref.explicitDislike = 0; // Clear dislike if previously set
    pref.notInterestedCount = 0;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);

    // Boost artist
    const profile = songProfiles.get(songId) || explorationPool.get(songId)?.profile;
    if (profile?.artist) {
        adjustArtistScore(profile.artist, 2);
    }

    // Graduate immediately if in exploration
    tryGraduateFromExploration(songId);

}

export function clearExplicitLike(songId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.explicitLike = 0;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);
}

export function recordExplicitDislike(songId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.explicitDislike = 1;
    pref.explicitLike = 0; // Clear like if previously set
    invalidateSmartMixCache();
    recomputeSongPreference(pref);

    // Demote artist
    const profile = songProfiles.get(songId) || explorationPool.get(songId)?.profile;
    if (profile?.artist) {
        adjustArtistScore(profile.artist, -5);
    }

}

export function recordNotInterested(songId, options = {}) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.explicitLike = 0;
    pref.explicitDislike = 1;
    pref.notInterestedCount = (pref.notInterestedCount || 0) + 1;
    pref.notInterestedReason = options.reason || 'not_interested';
    pref.notInterestedAt = Date.now();
    invalidateSmartMixCache();
    recomputeSongPreference(pref);

    const profile = getProfile(songId);
    if (profile?.artist) {
        adjustArtistScore(profile.artist, -5);
    }
}

export function clearNegativeFeedback(songId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.explicitDislike = 0;
    pref.notInterestedCount = 0;
    delete pref.notInterestedReason;
    delete pref.notInterestedAt;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);
}

export function recordSearchIntent(query, resultId) {
    if (!isEnabled()) return;
    ensureHydrated();
    if (!resultId) return;
    const pref = getOrCreateSongPreference(resultId);
    pref.searchIntentCount += 1;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);
}

export function recordPlaylistAdd(songId, playlistId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.playlistAddCount += 1;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);

    // Graduate immediately
    tryGraduateFromExploration(songId);
}

export function recordQueueAdd(songId) {
    if (!isEnabled()) return;
    ensureHydrated();
    const pref = getOrCreateSongPreference(songId);
    pref.queueAddCount += 1;
    invalidateSmartMixCache();
    recomputeSongPreference(pref);
}

// ==================== SIMILARITY ====================
function metadataSimilarity(a, b) {
    if (!a || !b) return 0;
    let score = 0;
    let maxScore = 0;

    // Song identity from normalized title/artist catches real YouTube variants where
    // uploaders differ but the track identity is the same.
    maxScore += 0.8;
    const identityA = getSongIdentityKey(a);
    const identityB = getSongIdentityKey(b);
    if (identityA && identityB && identityA === identityB) {
        score += 0.8;
    }

    // Artist
    maxScore += 1;
    if (a.artist && b.artist && a.artist.toLowerCase() === b.artist.toLowerCase()) {
        score += 1;
    }

    // Album
    maxScore += 0.5;
    if (a.album && b.album && a.album.toLowerCase() === b.album.toLowerCase()) {
        score += 0.5;
    }

    // Genre
    maxScore += 0.5;
    if (a.genre && b.genre && a.genre.toLowerCase() === b.genre.toLowerCase()) {
        score += 0.5;
    }

    // Year proximity
    maxScore += 0.3;
    if (a.year && b.year) {
        const diff = Math.abs(a.year - b.year);
        if (diff <= 1) {
            score += 0.3;
        } else if (diff <= 3) {
            score += 0.15;
        }
    }

    // Duration proximity (proxy for song type)
    maxScore += 0.2;
    if (a.duration && b.duration) {
        const diff = Math.abs(a.duration - b.duration);
        if (diff <= 30) {
            score += 0.2;
        } else if (diff <= 60) {
            score += 0.1;
        }
    }

    if (maxScore === 0) return 0;
    return score / maxScore;
}

function behaviorSimilarity(prefA, prefB) {
    if (!prefA || !prefB) return 0;
    const scoreA = getEffectiveLikeScore(prefA);
    const scoreB = getEffectiveLikeScore(prefB);
    const diff = Math.abs(scoreA - scoreB);
    const maxDiff = 20;
    const sim = 1 - Math.min(diff / maxDiff, 1);
    return sim;
}

function getCachedMetadataSimilarity(songA, songB) {
    const idA = songA.songId;
    const idB = songB.songId;

    // Sort IDs to ensure cache key consistency (sim(A,B) == sim(B,A))
    const cacheKey = JSON.stringify([idA, idB].sort());

    if (metadataCache.has(cacheKey)) {
        return metadataCache.get(cacheKey);
    }

    const meta = metadataSimilarity(songA, songB);
    metadataCache.set(cacheKey, meta);
    return meta;
}

function combinedSimilarity(songA, songB, metadataScore = null) {
    const meta = Number.isFinite(metadataScore)
        ? metadataScore
        : getCachedMetadataSimilarity(songA, songB);
    const idA = songA.songId;
    const idB = songB.songId;
    const prefA = songPreferences.get(idA);
    const prefB = songPreferences.get(idB);
    const beh = behaviorSimilarity(prefA, prefB);
    return META_WEIGHT * meta + BEHAVIOR_WEIGHT * beh;
}

function invalidateMetadataCacheForSong(songId) {
    if (!songId || metadataCache.size === 0) return;

    for (const key of metadataCache.keys()) {
        try {
            const ids = JSON.parse(key);
            if (Array.isArray(ids) && ids.includes(songId)) {
                metadataCache.delete(key);
            }
        } catch {
            const ids = String(key).split(':');
            if (ids.includes(songId)) {
                metadataCache.delete(key);
            }
        }
    }
}

// ==================== CANDIDATE GENERATION ====================
export function getSimilarSongs(seedSongId, limit = 30) {
    if (!isEnabled()) return [];
    ensureHydrated();
    const seed = songProfiles.get(seedSongId) || explorationPool.get(seedSongId)?.profile;
    if (!seed) return [];

    const results = [];
    const resultIds = new Set();

    // Search in main profiles
    for (const [id, song] of songProfiles.entries()) {
        if (id === seedSongId) continue;
        const pref = songPreferences.get(id);
        if (isBlocked(id) || pref?.explicitDislike) continue; // Exclude disliked
        if (!isLikelyMusicOrPodcast(song)) continue; // Double check filtering
        const metadataScore = getCachedMetadataSimilarity(seed, song);
        if (metadataScore < MIN_METADATA_SIMILARITY_FOR_SIMILAR_SONG) continue;
        const sim = combinedSimilarity(seed, song, metadataScore);
        resultIds.add(id);
        results.push({ songId: id, similarity: sim, metadataSimilarity: metadataScore, isExploration: false });
    }

    // Also include exploration candidates
    for (const [id, exp] of explorationPool.entries()) {
        if (id === seedSongId) continue;
        if (resultIds.has(id)) continue;
        if (isBlocked(id)) continue;
        if (!isLikelyMusicOrPodcast(exp.profile)) continue; // Double check filtering
        const metadataScore = getCachedMetadataSimilarity(seed, exp.profile);
        if (metadataScore < MIN_METADATA_SIMILARITY_FOR_SIMILAR_SONG) continue;
        const sim = combinedSimilarity(seed, exp.profile, metadataScore);
        resultIds.add(id);
        results.push({ songId: id, similarity: sim, metadataSimilarity: metadataScore, isExploration: true });
    }

    results.sort((a, b) => b.similarity - a.similarity);
    return results.slice(0, limit);
}

/**
 * Async version of getSimilarSongs with yield points to prevent main thread blocking.
 * Use this for large libraries (1000+ tracks) to keep UI responsive.
 * @param {string} seedSongId - ID of the seed track
 * @param {number} limit - Maximum number of results (default: 30)
 * @returns {Promise<Array<{songId: string, similarity: number, isExploration: boolean}>>}
 */
export async function getSimilarSongsAsync(seedSongId, limit = 30) {
    if (!isEnabled()) return [];
    ensureHydrated();
    const seed = songProfiles.get(seedSongId) || explorationPool.get(seedSongId)?.profile;
    if (!seed) return [];

    const results = [];
    const resultIds = new Set();
    let iterCount = 0;
    const YIELD_INTERVAL = 50; // Yield every 50 iterations

    // Search in main profiles with yield
    for (const [id, song] of songProfiles.entries()) {
        if (id === seedSongId) continue;

        // Yield to main thread periodically to keep UI responsive
        if (++iterCount % YIELD_INTERVAL === 0) {
            await new Promise(r => setTimeout(r, 0));
        }

        const pref = songPreferences.get(id);
        if (isBlocked(id) || pref?.explicitDislike) continue;
        if (!isLikelyMusicOrPodcast(song)) continue;
        const metadataScore = getCachedMetadataSimilarity(seed, song);
        if (metadataScore < MIN_METADATA_SIMILARITY_FOR_SIMILAR_SONG) continue;
        const sim = combinedSimilarity(seed, song, metadataScore);
        resultIds.add(id);
        results.push({ songId: id, similarity: sim, metadataSimilarity: metadataScore, isExploration: false });
    }

    // Also include exploration candidates with yield
    for (const [id, exp] of explorationPool.entries()) {
        if (id === seedSongId) continue;

        if (++iterCount % YIELD_INTERVAL === 0) {
            await new Promise(r => setTimeout(r, 0));
        }

        if (resultIds.has(id)) continue;
        if (isBlocked(id)) continue;
        if (!isLikelyMusicOrPodcast(exp.profile)) continue;
        const metadataScore = getCachedMetadataSimilarity(seed, exp.profile);
        if (metadataScore < MIN_METADATA_SIMILARITY_FOR_SIMILAR_SONG) continue;
        const sim = combinedSimilarity(seed, exp.profile, metadataScore);
        resultIds.add(id);
        results.push({ songId: id, similarity: sim, metadataSimilarity: metadataScore, isExploration: true });
    }

    results.sort((a, b) => b.similarity - a.similarity);
    return results.slice(0, limit);
}

// ==================== FATIGUE & DIVERSITY ====================
function applyFatiguePenalty(candidates, lastSongId) {
    const now = Date.now();
    const recentCutoff30m = now - 30 * 60 * 1000;
    const recentCutoff2h = now - 2 * 60 * 60 * 1000;
    const recentIds30m = new Set(playHistory.filter(h => h.playedAt >= recentCutoff30m).map(h => h.songId));
    const recentIds2h = new Set(playHistory.filter(h => h.playedAt >= recentCutoff2h).map(h => h.songId));

    // Count today's plays per track
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();
    const todayPlays = {};
    playHistory.filter(h => h.playedAt >= todayStart).forEach(h => {
        todayPlays[h.songId] = (todayPlays[h.songId] || 0) + 1;
    });

    // Count today's artist plays
    const artistPlaysToday = {};
    playHistory.filter(h => h.playedAt >= todayStart).forEach(h => {
        const profile = songProfiles.get(h.songId) || explorationPool.get(h.songId)?.profile;
        if (profile?.artist) {
            artistPlaysToday[profile.artist] = (artistPlaysToday[profile.artist] || 0) + 1;
        }
    });

    const lastProfile = songProfiles.get(lastSongId) || explorationPool.get(lastSongId)?.profile;

    return candidates.map(c => {
        let score = c.score;
        const profile = songProfiles.get(c.id) || explorationPool.get(c.id)?.profile;

        // Recency penalties
        if (recentIds30m.has(c.id)) {
            score *= 0.5;
        } else if (recentIds2h.has(c.id)) {
            score *= 0.75;
        }

        // Daily repeat penalty
        if (todayPlays[c.id] >= 3) {
            score *= 0.25;
        }

        // Artist fatigue
        if (profile?.artist && artistPlaysToday[profile.artist] >= 5) {
            score *= 0.6;
        }

        // Same artist as last track penalty
        if (lastProfile?.artist && profile?.artist === lastProfile.artist) {
            score *= 0.85; // Base penalty

            // STRICTER: Check for consecutive artist plays
            // We want to prevent 3 in a row
            let consecutiveCount = 0;
            for (let i = 0; i < playHistory.length; i++) {
                const h = playHistory[i];
                const hProfile = songProfiles.get(h.songId) || explorationPool.get(h.songId)?.profile;
                if (hProfile?.artist === lastProfile.artist) {
                    consecutiveCount++;
                } else {
                    break;
                }
                if (consecutiveCount >= 2) break;
            }

            if (consecutiveCount >= 2) {
                score *= 0.3; // Heavy penalty if already played 2+ of this artist in a row
            }
        }

        return { ...c, score };
    });
}

function applyDiversity(candidates, maxPerArtist = 3) {
    const artistCounts = {};
    const result = [];

    for (const c of candidates) {
        const profile = songProfiles.get(c.id) || explorationPool.get(c.id)?.profile;
        const artist = profile?.artist || 'unknown';

        if (!artistCounts[artist]) artistCounts[artist] = 0;

        if (artistCounts[artist] < maxPerArtist) {
            result.push(c);
            artistCounts[artist]++;
        }
    }

    return result;
}

function addCandidateSignal(candidates, id, source, score, reason, metrics = {}, seedId = null) {
    if (!id || isBlocked(id)) return null;
    const profile = getProfile(id);
    if (!profile || !isLikelyMusicOrPodcast(profile)) return null;

    let candidate = candidates.get(id);
    if (!candidate) {
        candidate = createEmptyCandidate(id, source);
        candidates.set(id, candidate);
    }

    candidate.score += Number.isFinite(score) ? score : 0;
    candidate.sourceHits.add(source);
    if (seedId && !candidate.seedIds.has(seedId)) {
        candidate.seedIds.add(seedId);
        candidate.seedHits = candidate.seedIds.size;
    }
    Object.entries(metrics).forEach(([key, value]) => {
        candidate.metrics[key] = (candidate.metrics[key] || 0) + value;
    });
    addReason(candidate, reason);
    return candidate;
}

function getRecommendationReason(candidate, seedSongId = null) {
    if (candidate.reasons.length > 0) return candidate.reasons[0];
    return generateExplanation(candidate.id, seedSongId);
}

function getSeedTitle(seedSongId) {
    const seed = getProfile(seedSongId);
    return seed?.title || 'this track';
}

function addPreferenceAndArtistSignals(candidates, options = {}) {
    for (const candidate of candidates.values()) {
        const pref = songPreferences.get(candidate.id);
        const profile = getProfile(candidate.id);
        const allowPreferenceBoost = options.type !== 'up-next'
            || candidate.sourceHits.has('sequence')
            || (candidate.metrics.metadata || 0) >= MIN_UP_NEXT_METADATA_FOR_PREFERENCE_BOOST;

        if (pref && allowPreferenceBoost) {
            const preferenceScore = getEffectiveLikeScore(pref);
            if (preferenceScore !== 0) {
                candidate.score += preferenceScore * rankingWeights.preference;
                candidate.metrics.preference += preferenceScore;
                if (preferenceScore > 0) addReason(candidate, 'You have shown strong interest in this track');
            }
        }

        if (profile?.artist && allowPreferenceBoost) {
            const artistScore = artistScores.get(profile.artist);
            if (artistScore?.score) {
                candidate.score += artistScore.score * rankingWeights.artistAffinity;
                candidate.metrics.artistAffinity += artistScore.score;
                if (artistScore.score > 0) addReason(candidate, `Because you listen to ${profile.artist}`);
            }
        }

        if (candidate.seedHits > 1) {
            const boost = (candidate.seedHits - 1) * rankingWeights.multiSeed;
            candidate.score += boost;
            candidate.metrics.multiSeed = (candidate.metrics.multiSeed || 0) + boost;
            addReason(candidate, 'Matches multiple recent listens');
        }
    }
}

function selectWithArtistCap(candidates, limit, maxPerArtist, selected = []) {
    const result = [...selected];
    const selectedIds = new Set(result.map(candidate => candidate.id));
    const selectedSongKeys = new Set();
    const artistCounts = {};

    result.forEach(candidate => {
        const profile = getProfile(candidate.id);
        const artist = profile?.artist || 'unknown';
        artistCounts[artist] = (artistCounts[artist] || 0) + 1;
        const songKey = getSongIdentityKey(profile);
        if (songKey) selectedSongKeys.add(songKey);
    });

    for (const candidate of candidates) {
        if (result.length >= limit) break;
        if (selectedIds.has(candidate.id)) continue;

        const profile = getProfile(candidate.id);
        const songKey = getSongIdentityKey(profile);
        if (songKey && selectedSongKeys.has(songKey)) continue;

        const artist = profile?.artist || 'unknown';
        const count = artistCounts[artist] || 0;
        if (count >= maxPerArtist) continue;

        result.push(candidate);
        selectedIds.add(candidate.id);
        if (songKey) selectedSongKeys.add(songKey);
        artistCounts[artist] = count + 1;
    }

    return result;
}

function finalizeShelf(type, candidateMap, options = {}, metadata = {}) {
    const requestedLimit = options.limit ?? 20;
    const numericLimit = Number.isFinite(Number(requestedLimit)) ? Number(requestedLimit) : 20;
    const limit = Math.max(0, Math.floor(numericLimit));
    const salt = `${type}:${metadata.seedSongId || metadata.seedIds?.join(',') || ''}`;
    const maxPerArtist = options.maxPerArtist
        ?? (type === 'up-next' ? diversityConfig.upNextMaxPerArtist : diversityConfig.maxPerArtist);
    const explorationRatio = options.explorationRatio
        ?? (type === 'daily-mix' ? sourceQuotas.dailyMixExplorationRatio : sourceQuotas.smartMixExplorationRatio);

    let candidates = Array.from(candidateMap.values())
        .filter(candidate => candidate.id && !isBlocked(candidate.id) && getProfile(candidate.id));

    if (metadata.excludeIds?.size) {
        candidates = candidates.filter(candidate => !metadata.excludeIds.has(candidate.id));
    }

    candidates = applyFatiguePenalty(candidates, metadata.lastSongId || metadata.seedSongId || playHistory[0]?.songId || null);
    addPreferenceAndArtistSignals(candidates, { type });
    sortCandidatesStable(candidates, salt);

    let selected = [];
    const explorationCandidates = candidates.filter(candidate =>
        explorationPool.has(candidate.id) || candidate.sourceHits.has('exploration')
    );

    if (explorationRatio > 0 && explorationCandidates.length > 0 && limit > 0) {
        const explorationTarget = Math.min(
            explorationCandidates.length,
            limit === 1 ? 0 : Math.max(1, Math.floor(limit * explorationRatio))
        );
        const primaryTarget = Math.max(0, limit - explorationTarget);
        const primaryCandidates = candidates.filter(candidate => !explorationCandidates.includes(candidate));
        selected = selectWithArtistCap(primaryCandidates, primaryTarget, maxPerArtist);
        selected = selectWithArtistCap(explorationCandidates, limit, maxPerArtist, selected);
        selected = selectWithArtistCap(candidates, limit, maxPerArtist, selected);
    } else {
        selected = selectWithArtistCap(candidates, limit, maxPerArtist);
    }

    const diagnostics = selected.slice(0, engineLimits.maxDiagnostics).map(candidate => {
        const profile = getProfile(candidate.id);
        return {
            id: candidate.id,
            title: profile?.title || '',
            artist: profile?.artist || '',
            score: Number(candidate.score.toFixed(4)),
            reason: getRecommendationReason(candidate, metadata.seedSongId),
            sources: Array.from(candidate.sourceHits),
            metrics: Object.fromEntries(
                Object.entries(candidate.metrics).map(([key, value]) => [key, Number((value || 0).toFixed(4))])
            ),
        };
    });

    return {
        type,
        ids: selected.map(candidate => candidate.id),
        items: selected.map(candidate => profileToTrack(getProfile(candidate.id), {
            recommendationScore: Number(candidate.score.toFixed(4)),
            recommendationReason: getRecommendationReason(candidate, metadata.seedSongId),
            recommendationSources: Array.from(candidate.sourceHits),
        })),
        diagnostics,
        seedArtists: metadata.seedArtists || [],
        seedCount: metadata.seedCount || 0,
        generatedAt: Date.now(),
    };
}

function collectUpNextCandidates(seedSongId, options = {}) {
    const candidates = new Map();
    if (!seedSongId || !getProfile(seedSongId)) return candidates;

    const seedTitle = getSeedTitle(seedSongId);
    for (const [targetId, edge] of getCoListenTargets(seedSongId).entries()) {
        if (targetId === seedSongId) continue;
        const coListenScore = getCoListenScore(seedSongId, targetId);
        if (coListenScore <= 0) continue;
        addCandidateSignal(
            candidates,
            targetId,
            'sequence',
            coListenScore * rankingWeights.coListen + Math.min(edge.count || 0, 5) * 0.05,
            `Often played after ${seedTitle}`,
            { coListen: coListenScore },
            seedSongId
        );
    }

    getSimilarSongs(seedSongId, options.candidateLimit || 80).forEach(item => {
        addCandidateSignal(
            candidates,
            item.songId,
            item.isExploration ? 'exploration' : 'metadata',
            item.similarity * rankingWeights.metadata,
            item.isExploration ? 'Fresh recommendation from related music' : generateExplanation(item.songId, seedSongId),
            { metadata: item.metadataSimilarity ?? item.similarity, exploration: item.isExploration ? 1 : 0 },
            seedSongId
        );
    });

    return candidates;
}

function collectDailyMixCandidates(options = {}) {
    const candidates = new Map();
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

    for (const [id, pref] of songPreferences.entries()) {
        if (isBlocked(id)) continue;
        const profile = getProfile(id);
        if (!profile) continue;
        const score = getEffectiveLikeScore(pref);
        const hasRecentEngagement = pref.lastPlayedAt >= sevenDaysAgo || pref.explicitLike || pref.playlistAddCount > 0 || pref.queueAddCount > 0;
        if (!hasRecentEngagement && score <= 0) continue;

        addCandidateSignal(
            candidates,
            id,
            'preference',
            Math.max(score, 0.1) * rankingWeights.preference,
            pref.explicitLike ? 'From your liked tracks' : 'Based on your recent listening',
            { preference: score }
        );
    }

    for (const [id, exp] of explorationPool.entries()) {
        if (isBlocked(id)) continue;
        const ageDays = Math.max(0, (now - (exp.addedAt || now)) / (1000 * 60 * 60 * 24));
        const freshness = Math.max(0, 1 - ageDays / 14);
        addCandidateSignal(
            candidates,
            id,
            'exploration',
            rankingWeights.exploration + freshness * rankingWeights.freshness,
            'New music to explore',
            { exploration: 1, freshness }
        );
    }

    if (candidates.size === 0) {
        for (const [id] of songProfiles.entries()) {
            if (isBlocked(id)) continue;
            addCandidateSignal(candidates, id, 'library', 0.1, 'From your library');
        }
    }

    return candidates;
}

function collectSmartMixCandidates(options = {}) {
    const candidates = new Map();
    const recentHistory = [];
    const seen = new Set();
    const seedArtistsCount = new Map();

    for (const entry of playHistory) {
        if (!seen.has(entry.songId) && getProfile(entry.songId)) {
            recentHistory.push(entry.songId);
            seen.add(entry.songId);

            const profile = getProfile(entry.songId);
            if (profile?.artist) {
                seedArtistsCount.set(profile.artist, (seedArtistsCount.get(profile.artist) || 0) + 1);
            }
        }
        if (recentHistory.length >= (options.seedLimit || 20)) break;
    }

    recentHistory.forEach((seedId, index) => {
        const recencyWeight = 1.0 - (index / Math.max(recentHistory.length, 1)) * 0.5;

        for (const [targetId] of getCoListenTargets(seedId).entries()) {
            if (seen.has(targetId)) continue;
            const coListenScore = getCoListenScore(seedId, targetId);
            if (coListenScore <= 0) continue;
            addCandidateSignal(
                candidates,
                targetId,
                'sequence',
                coListenScore * rankingWeights.coListen * recencyWeight,
                `Often played after ${getSeedTitle(seedId)}`,
                { coListen: coListenScore },
                seedId
            );
        }

        getSimilarSongs(seedId, options.candidateLimit || 15).forEach(item => {
            if (seen.has(item.songId)) return;
            addCandidateSignal(
                candidates,
                item.songId,
                item.isExploration ? 'exploration' : 'metadata',
                item.similarity * rankingWeights.metadata * recencyWeight,
                item.isExploration ? 'Fresh recommendation from related music' : generateExplanation(item.songId, seedId),
                { metadata: item.metadataSimilarity ?? item.similarity, exploration: item.isExploration ? 1 : 0 },
                seedId
            );
        });
    });

    return {
        candidates,
        recentHistory,
        seedArtists: Array.from(seedArtistsCount.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([artist]) => artist),
    };
}

export function getRecommendationShelf(type = 'smart-mix', options = {}) {
    if (!isEnabled()) {
        return { type, ids: [], items: [], diagnostics: [], seedArtists: [], seedCount: 0, generatedAt: Date.now() };
    }
    ensureHydrated();

    const normalizedType = String(type || 'smart-mix').toLowerCase();
    if (normalizedType === 'up-next') {
        const seedSongId = options.seedSongId || playHistory[0]?.songId || null;
        const candidates = collectUpNextCandidates(seedSongId, options);
        if (candidates.size === 0) {
            return finalizeShelf('up-next', collectDailyMixCandidates(options), options, {
                seedSongId,
                lastSongId: seedSongId,
                excludeIds: new Set(seedSongId ? [seedSongId] : []),
            });
        }
        return finalizeShelf('up-next', candidates, options, {
            seedSongId,
            lastSongId: seedSongId,
            excludeIds: new Set(seedSongId ? [seedSongId] : []),
        });
    }

    if (normalizedType === 'daily-mix' || normalizedType === 'daily') {
        return finalizeShelf('daily-mix', collectDailyMixCandidates(options), options);
    }

    const smartMix = collectSmartMixCandidates(options);
    if (smartMix.recentHistory.length === 0) {
        return finalizeShelf('smart-mix', collectDailyMixCandidates(options), options, {
            seedArtists: [],
            seedCount: 0,
        });
    }

    return finalizeShelf('smart-mix', smartMix.candidates, options, {
        seedIds: smartMix.recentHistory,
        seedArtists: smartMix.seedArtists,
        seedCount: smartMix.recentHistory.length,
        lastSongId: smartMix.recentHistory[0],
        excludeIds: new Set(smartMix.recentHistory),
    });
}

// ==================== NEXT SONG RECOMMENDATION ====================
export function getNextRecommendedSong(lastSongId) {
    if (!isEnabled()) return null;
    const shelf = getRecommendationShelf('up-next', {
        seedSongId: lastSongId,
        limit: 5,
        explorationRatio: 0,
    });

    if (typeof window !== 'undefined' && shelf.ids.length < 5) {
        injectGlobalCandidates().catch(e => console.warn('Global inject failed:', e));
    }

    return shelf.ids[0] || null;
}

// ==================== GLOBAL INJECTION ====================
let lastGlobalInject = 0;

export async function injectGlobalCandidates(force = false) {
    if (!isEnabled()) return;
    const now = Date.now();
    // Only run every 30 mins unless forced
    if (!force && (now - lastGlobalInject < 30 * 60 * 1000)) return;

    lastGlobalInject = now;
    const requestGeneration = asyncMutationGeneration;

    try {
        // Fetch in parallel
        const [trending, newReleases] = await Promise.all([
            getTrendingVideos().catch(() => []),
            getNewReleases().catch(() => [])
        ]);

        if (requestGeneration !== asyncMutationGeneration) return;

        const candidates = [...trending, ...newReleases];

        candidates.forEach(t => {
            // Register track (normalizes data)
            // Passing toExploration=true puts it in pool
            registerTrack(t, true);

            // Give initial boost to ensure visibility in exploration
            if (t.id || t.videoId) {
                const id = t.id || t.videoId;
                const exp = explorationPool.get(id);
                if (exp) {
                    // Set addedAt to now to prioritize in daily mix
                    exp.addedAt = Date.now();
                }
            }
        });

        persistToStorage();
    } catch (e) {
        console.warn('[Recommendation] Failed to inject global candidates:', e);
    }
}

// ==================== EXPLANATION GENERATION ====================
export function generateExplanation(songId, seedSongId = null) {
    const profile = songProfiles.get(songId) || explorationPool.get(songId)?.profile;
    const pref = songPreferences.get(songId);
    const isExploration = explorationPool.has(songId);

    if (isExploration) {
        return "Something new to explore 🔍";
    }

    if (seedSongId) {
        const seedProfile = songProfiles.get(seedSongId);
        if (seedProfile?.artist && profile?.artist && seedProfile.artist === profile.artist) {
            return `More from ${profile.artist}`;
        }
        if (seedProfile?.album && profile?.album && seedProfile.album === profile.album) {
            return `From the same album`;
        }
    }

    if (pref?.explicitLike) {
        return "One of your favorites ❤️";
    }

    if (pref?.replayCount && pref.replayCount >= 2) {
        return "You often replay this";
    }

    if (pref?.completeCount && pref.completeCount >= 3) {
        return "You usually finish songs like this";
    }

    if (profile?.artist) {
        const artistScore = artistScores.get(profile.artist);
        if (artistScore && artistScore.score > 5) {
            return `Because you listen to ${profile.artist}`;
        }
    }

    // Time-based
    const hour = new Date().getHours();
    if (hour >= 22 || hour < 6) {
        return "Perfect for late night sessions 🌙";
    } else if (hour >= 6 && hour < 12) {
        return "Great for your morning ☀️";
    }

    return "Curated for you";
}

// ==================== SMART MIX GENERATION ====================
/**
 * Generates a mix based specifically on the last 20 songs in history.
 * Each of the last 20 songs acts as a 'seed', with more recent seeds having higher weight.
 * @param {number} limit - Number of recommendations to return
 * @param {boolean} forceRefresh - If true, bypass cache
 * @returns {{ ids: string[], seedArtists: string[], seedCount: number }} - Recommendation IDs and metadata
 */
export function getSmartMixRecommendations(limit = 20, forceRefresh = false) {
    if (!isEnabled()) return { ids: [], seedArtists: [], seedCount: 0 };

    const now = Date.now();
    const requestedLimit = Math.max(0, Math.floor(Number.isFinite(Number(limit)) ? Number(limit) : 20));
    const cacheFresh = smartMixCache.ids.length > 0 && (now - smartMixCache.generatedAt) < SMART_MIX_CACHE_TTL;

    if (!forceRefresh && cacheFresh && smartMixCache.ids.length >= requestedLimit) {
        return {
            ids: smartMixCache.ids.slice(0, requestedLimit),
            seedArtists: smartMixCache.seedArtists,
            seedCount: smartMixCache.seedCount
        };
    }

    const shelf = getRecommendationShelf('smart-mix', {
        limit: Math.max(requestedLimit, 30),
    });

    smartMixCache = {
        ids: shelf.ids,
        seedArtists: shelf.seedArtists,
        seedCount: shelf.seedCount,
        generatedAt: now,
    };

    return {
        ids: shelf.ids.slice(0, requestedLimit),
        seedArtists: shelf.seedArtists,
        seedCount: shelf.seedCount
    };
}

/**
 * Force refresh the Smart Mix cache
 */
export function invalidateSmartMixCache() {
    smartMixCache = { ids: [], seedArtists: [], seedCount: 0, generatedAt: 0 };
}


// ==================== DAILY MIX GENERATION ====================
export function generateDailyMix(limit = 30) {
    if (!isEnabled()) return [];
    return getRecommendationShelf('daily-mix', { limit }).ids;
}

// ==================== CONTINUE LISTENING ====================
export function generateContinueListening(limit = 10) {
    if (!isEnabled()) return [];

    const session = getOrCreateSession();
    if (session.tracks.length < 2) return [];

    // Get tracks from current session not fully completed
    const sessionTrackIds = session.tracks.map(t => t.songId);
    const incomplete = sessionTrackIds.filter(id => {
        const pref = songPreferences.get(id);
        return pref && pref.playCount > 0 && pref.completeCount < pref.playCount;
    });

    // Also find similar to session tracks
    const sessionProfiles = sessionTrackIds.map(id => songProfiles.get(id) || explorationPool.get(id)?.profile).filter(Boolean);
    const similar = [];
    for (const profile of sessionProfiles.slice(-3)) {
        const sims = getSimilarSongs(profile.songId, 5);
        similar.push(...sims.map(s => s.songId));
    }

    // Combine and dedupe
    const combined = [...new Set([...incomplete, ...similar])];
    return combined.slice(0, limit);
}

// ==================== PERSISTENCE ====================
function persistToStorage() {
    try {
        // ARCHITECTURAL MAINTENANCE: Cleanup old profiles to keep storage size small
        // We only keep profiles/prefs for tracks that are:
        // 1. In playHistory (last 100)
        // 2. Favorited or in a Playlist
        // 3. In exploration pool
        const essentialIds = new Set([
            ...playHistory.map(h => h.songId),
            ...Array.from(songPreferences.entries())
                .filter(([_, p]) => p.explicitLike || p.playlistAddCount > 0)
                .map(([id, _]) => id),
            ...Array.from(explorationPool.keys())
        ]);

        // If we have too many profiles (e.g. > 1000), purge non-essential ones
        if (songProfiles.size > 1000) {
            for (const id of songProfiles.keys()) {
                if (!essentialIds.has(id)) {
                    songProfiles.delete(id);
                    songPreferences.delete(id);
                }
            }
        }

        // Limit artist scores to top 500 active artists
        if (artistScores.size > 500) {
            const sortedArtists = Array.from(artistScores.values())
                .sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
            artistScores.clear();
            sortedArtists.slice(0, 500).forEach(as => artistScores.set(as.artist, as));
        }

        localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(Array.from(songProfiles.values())));
        localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(Array.from(songPreferences.values())));
        localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(playHistory.slice(0, 100)));
        localStorage.setItem(STORAGE_KEY_EXPLORATION, JSON.stringify(Array.from(explorationPool.entries())));
        localStorage.setItem(STORAGE_KEY_ARTIST_SCORES, JSON.stringify(Array.from(artistScores.values())));
        localStorage.setItem(
            STORAGE_KEY_CO_LISTEN,
            JSON.stringify(Array.from(coListenGraph.entries()).map(([sourceId, targets]) => [
                sourceId,
                Array.from(targets.entries())
            ]))
        );
        if (sessionData) {
            localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify(sessionData));
        }
    } catch (err) {
        console.warn('Recommendation persistence failed:', err);
    }
}

function hydrateFromStorage() {
    try {
        const storedProfiles = parseStoredArray(STORAGE_KEY_PROFILES);
        const storedPrefs = parseStoredArray(STORAGE_KEY_PREFS);
        const storedHistory = parseStoredArray(STORAGE_KEY_HISTORY);
        const storedExploration = parseStoredArray(STORAGE_KEY_EXPLORATION);
        const storedArtists = parseStoredArray(STORAGE_KEY_ARTIST_SCORES);
        const storedSession = parseStoredObject(STORAGE_KEY_SESSION);
        const storedCoListen = parseStoredArray(STORAGE_KEY_CO_LISTEN);

        songProfiles.clear();
        songPreferences.clear();
        explorationPool.clear();
        artistScores.clear();
        coListenGraph.clear();

        storedProfiles.forEach(p => {
            if (p && p.songId) songProfiles.set(p.songId, p);
        });
        storedPrefs.forEach(pref => {
            if (pref && pref.songId) {
                songPreferences.set(pref.songId, {
                    notInterestedCount: 0,
                    ...pref,
                });
            }
        });
        playHistory = Array.isArray(storedHistory) ? storedHistory : [];
        storedExploration.forEach((entry) => {
            if (!Array.isArray(entry)) return;
            const [id, exp] = entry;
            if (id && exp) explorationPool.set(id, exp);
        });
        storedArtists.forEach(as => {
            if (as && as.artist) artistScores.set(as.artist, as);
        });
        if (storedSession && storedSession.startedAt) {
            sessionData = storedSession;
        }
        storedCoListen.forEach((entry) => {
            if (!Array.isArray(entry)) return;
            const [sourceId, targetEntries] = entry;
            if (!sourceId || !Array.isArray(targetEntries)) return;
            const targets = new Map();
            targetEntries.forEach((targetEntry) => {
                if (!Array.isArray(targetEntry)) return;
                const [targetId, edge] = targetEntry;
                if (!targetId || !edge) return;
                targets.set(targetId, {
                    sourceId,
                    targetId,
                    weight: edge.weight || 0,
                    count: edge.count || 0,
                    lastUpdatedAt: edge.lastUpdatedAt || Date.now(),
                });
            });
            if (targets.size > 0) coListenGraph.set(sourceId, targets);
        });
    } catch (err) {
        console.warn('Recommendation hydration failed:', err);
    }
}

// ==================== YOUTUBE PRIMING ====================
let primeCounter = 0;

const isYouTubeSeedId = (songId) => (
    typeof songId === 'string' &&
    songId.length > 0 &&
    !songId.startsWith('local-')
);

async function primeRelatedCandidates(seedId) {
    if (!isEnabled()) return;
    if (!isYouTubeSeedId(seedId)) return;
    const requestGeneration = asyncMutationGeneration;
    try {
        // Strategy:
        // 1. Usually fetch related for the current song (Context Continuity)
        // 2. Every 3rd time, fetch related for a random history song (Diversity Jump)

        let targetSeedId = seedId;

        primeCounter++;
        if (primeCounter % 3 === 0 && playHistory.length > 5) {
            // Pick random song from history (excluding last 3)
            const oldHistory = playHistory.slice(3);
            const randomEntry = oldHistory[Math.floor(Math.random() * oldHistory.length)];
            if (randomEntry && isYouTubeSeedId(randomEntry.songId)) {
                targetSeedId = randomEntry.songId;
            }
        }

        if (!isYouTubeSeedId(targetSeedId)) return;

        const related = await getRelatedVideos(targetSeedId, 10);
        if (requestGeneration !== asyncMutationGeneration) return;

        // Register to EXPLORATION pool, not main profiles
        // Note: registerTrack handles filtering of non-music
        registerTracks(related, true);

    } catch (err) {
        console.warn('[Recommendation] Related prime skipped:', err?.message || err);
    }
}

/**
 * Primes the exploration pool using related videos from the user's top tracks.
 * This breaks the local context bubble while ensuring relevance.
 */
export async function primeFromBestTracks() {
    if (!isEnabled()) return;
    const requestGeneration = asyncMutationGeneration;

    // Get top tracks by score
    const candidates = [];
    for (const [id, pref] of songPreferences.entries()) {
        if (!isYouTubeSeedId(id)) continue;
        const score = getEffectiveLikeScore(pref);
        if (score > 1.5) { // Only tracks with some positive signal
            candidates.push({ id, score });
        }
    }

    // Sort by score desc
    candidates.sort((a, b) => b.score - a.score);

    // Take top 3 + 2 random from top 20 for variety
    const topSeeds = candidates.slice(0, 3);
    if (candidates.length > 3) {
        const randomPool = candidates.slice(3, 20);
        for (let i = 0; i < 2; i++) {
            if (randomPool.length === 0) break;
            const idx = Math.floor(Math.random() * randomPool.length);
            topSeeds.push(randomPool[idx]);
            randomPool.splice(idx, 1);
        }
    }

    if (topSeeds.length === 0) return;

    try {
        // Parallel fetch for speed
        const promises = topSeeds.map(seed =>
            getRelatedVideos(seed.id, 5)
                .then(related => {
                    if (requestGeneration !== asyncMutationGeneration) return;
                    if (related && related.length > 0) {
                        registerTracks(related, true);
                    }
                })
                .catch(e => console.warn(`[Recommendation] Failed to prime from ${seed.id}`, e))
        );

        await Promise.all(promises);

    } catch (e) {
        console.error('[Recommendation] primeFromBestTracks failed:', e);
    }
}

export function __resetRecommendationEngineForTests() {
    asyncMutationGeneration += 1;
    songProfiles.clear();
    songPreferences.clear();
    explorationPool.clear();
    artistScores.clear();
    coListenGraph.clear();
    metadataCache.clear();
    playHistory = [];
    currentPlaySession = null;
    sessionData = null;
    smartMixCache = { ids: [], seedArtists: [], seedCount: 0, generatedAt: 0 };
    hasHydrated = false;
    lastGlobalInject = 0;
    primeCounter = 0;
    isEngineConfigEnabled = true;
}
