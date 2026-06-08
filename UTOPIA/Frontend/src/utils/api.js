import axios from 'axios';
import { sanitizeMediaItem, sanitizeMediaItems, sanitizeTracks, sanitizeTrack } from './sanitizer.js';
import { createInFlightRequestDedupe, createSerialRequestQueue, createTtlRequestCache } from './requestDedupe.js';
import { createSearchResultCache } from './searchCache.js';

const DEFAULT_PACKAGED_API_PORT = 5000;
const APP_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

const getLocationSearchParam = (name) => {
  if (typeof window === 'undefined') return null;

  try {
    return new URLSearchParams(window.location?.search || '').get(name);
  } catch (error) {
    return null;
  }
};

const resolvePackagedApiPort = () => {
  const apiPort = Number.parseInt(getLocationSearchParam('apiPort'), 10);
  if (Number.isInteger(apiPort) && apiPort > 0 && apiPort <= 65535) {
    return apiPort;
  }

  return DEFAULT_PACKAGED_API_PORT;
};

const resolveApiAuthToken = () => {
  const appToken = getLocationSearchParam('appToken') || '';
  return APP_TOKEN_PATTERN.test(appToken) ? appToken : '';
};

const resolveApiBase = () => {
  if (import.meta.env?.VITE_API_BASE) return import.meta.env.VITE_API_BASE;

  if (import.meta.env?.DEV) {
    return 'http://127.0.0.1:5000/api/youtube';
  }

  const origin = typeof window !== 'undefined' ? window.location?.origin || '' : '';
  const protocol = typeof window !== 'undefined' ? window.location?.protocol || '' : '';

  // When served from http(s), keep relative /api to use the dev proxy
  if (protocol !== 'file:' && origin && origin !== 'null') {
    return `${origin}/api/youtube`;
  }

  // Packaged Electron loads over file:// — point straight at the bundled backend
  return `http://127.0.0.1:${resolvePackagedApiPort()}/api/youtube`;
};

const API_BASE = resolveApiBase();
const API_AUTH_TOKEN = resolveApiAuthToken();
export const LYRICS_CACHE_VERSION = 'lyrics-v2';

if (API_AUTH_TOKEN) {
  axios.defaults.headers.common['X-UTOPIA-App-Token'] = API_AUTH_TOKEN;
}

export const appendApiAuthToken = (params) => {
  if (API_AUTH_TOKEN) {
    params.set('appToken', API_AUTH_TOKEN);
  }

  return params;
};

// Export for use by other modules that need the API base URL
export { API_BASE, API_AUTH_TOKEN, resolveApiAuthToken, resolveApiBase };

const MAX_RETRIES = 2;
const RETRY_DELAY = 1000;
const DEFAULT_VIDEO_RESULTS = 30; // Reduced for faster response (was 150)
const MAX_BACKEND_RESULTS = 50; // Match backend limit (was 150)

// Frontend search cache (2 minute TTL)
const SEARCH_CACHE_TTL = 120000; // 2 minutes in milliseconds
const searchCache = createSearchResultCache({ ttlMs: SEARCH_CACHE_TTL });
const inFlightRequests = createInFlightRequestDedupe();
const backgroundRequestCache = createTtlRequestCache({ ttlMs: SEARCH_CACHE_TTL });
const streamPrefetchRequests = createInFlightRequestDedupe();
const streamPrefetchQueue = createSerialRequestQueue();

const isBrowserOffline = () => (
  typeof navigator !== 'undefined' &&
  navigator.onLine === false
);

const createOfflineError = () => {
  const error = new Error('You are offline. Reconnect and try again.');
  error.code = 'OFFLINE';
  return error;
};

const createConnectivityError = () => {
  const error = new Error('Cannot connect to the music service. Check the backend server or network connection and try again.');
  error.code = 'CONNECTIVITY_ERROR';
  return error;
};

export const isExpectedConnectivityError = (error) => (
  isBrowserOffline() ||
  error?.code === 'OFFLINE' ||
  error?.code === 'CONNECTIVITY_ERROR' ||
  error?.code === 'ERR_NETWORK' ||
  error?.code === 'NETWORK_ERROR' ||
  (!error?.response && Boolean(error?.request)) ||
  /network error|cannot connect|offline/i.test(error?.message || '')
);

const getCachedSearch = (key) => {
  const cached = searchCache.get(key);
  if (cached) {
    return cached;
  }
  return null;
};

const setCachedSearch = (key, data) => {
  return searchCache.set(key, data);
};

// AbortController for request cancellation
let searchController = null;
let suggestController = null;
const playlistSearchControllers = new Set();

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => {
    searchController?.abort();
    suggestController?.abort();
    playlistSearchControllers.forEach((controller) => controller.abort());
  });
}

/**
 * Get search suggestions for autocomplete
 * Merges local history matches with API suggestions
 * @param {string} query - Partial search query
 * @param {Object} localData - Local data for matching { searchHistory, recentlyPlayed, favorites }
 * @returns {Promise<{suggestions: Array, sources: Object}>}
 */
export const getSuggestions = async (query, localData = {}, options = {}) => {
  const { searchHistory = [], recentlyPlayed = [], favorites = [] } = localData;
  const { skipApi = false } = options;
  const trimmedQuery = (query || '').trim().toLowerCase();

  // CASE 1: Empty query - Return search history + recently played + favorites
  if (!trimmedQuery) {
    const suggestions = [];
    const sources = { history: 0, recent: 0, favorites: 0, api: 0 };

    // 1. History first (max 5)
    const historyItems = searchHistory.slice(0, 5).map(text => ({ text, type: 'history', id: null }));
    suggestions.push(...historyItems);
    sources.history = historyItems.length;

    // 2. Recently Played (up to 3)
    if (suggestions.length < 8) {
      const recentItems = recentlyPlayed
        .slice(0, 8 - suggestions.length)
        .map(t => ({
          id: t.id,
          text: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          type: 'recent'
        }));
      suggestions.push(...recentItems);
      sources.recent = recentItems.length;
    }

    // 3. Favorites (up to 2)
    if (suggestions.length < 8) {
      const favItems = favorites
        .filter(t => !suggestions.some(s => s.id === t.id))
        .slice(0, 8 - suggestions.length)
        .map(t => ({
          id: t.id,
          text: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          type: 'favorite'
        }));
      suggestions.push(...favItems);
      sources.favorites = favItems.length;
    }

    return { suggestions: sanitizeMediaItems(suggestions), sources };
  }

  // CASE 2: Actual typing - Filter all sources
  // Cancel previous suggestion request
  if (suggestController) {
    suggestController.abort();
  }
  suggestController = new AbortController();

  const suggestions = [];
  const sources = { history: 0, recent: 0, favorites: 0, api: 0 };

  // 1. Match from search history
  const historyMatches = searchHistory
    .filter(q => q.toLowerCase().includes(trimmedQuery))
    .slice(0, 3)
    .map(text => ({ text, type: 'history', id: null }));

  suggestions.push(...historyMatches);
  sources.history = historyMatches.length;

  // 2. Match from recently played
  const recentMatches = recentlyPlayed
    .filter(t => t.title?.toLowerCase().includes(trimmedQuery) ||
      t.artist?.toLowerCase().includes(trimmedQuery))
    .slice(0, 3)
    .map(t => ({
      id: t.id,
      text: t.title,
      artist: t.artist,
      thumbnail: t.thumbnail,
      type: 'recent'
    }));

  suggestions.push(...recentMatches);
  sources.recent = recentMatches.length;

  // 3. Match from favorites
  const favMatches = favorites
    .filter(t => t.title?.toLowerCase().includes(trimmedQuery) ||
      t.artist?.toLowerCase().includes(trimmedQuery))
    .filter(t => !recentMatches.some(r => r.id === t.id)) // Dedupe
    .slice(0, 2)
    .map(t => ({
      id: t.id,
      text: t.title,
      artist: t.artist,
      thumbnail: t.thumbnail,
      type: 'favorite'
    }));

  suggestions.push(...favMatches);
  sources.favorites = favMatches.length;

  // 4. Fetch API suggestions (if query length >= 2 and we have room)
  if (!skipApi && !isBrowserOffline() && suggestions.length < 10 && trimmedQuery.length >= 2) {
    try {
      // Fetch API suggestions with reasonable timeout and NO retries (fail fast)
      const response = await retryRequest(() =>
        axios.get(`${API_BASE}/suggest`, {
          params: { q: query },
          timeout: 5000, // Increased from 1500ms to 5000ms to handle backend latency
          signal: suggestController.signal,
        }),
        0 // retries: 0 (don't retry autocomplete, it's irrelevant if user types more)
      );

      const apiSuggestions = (response.data.suggestions || [])
        .filter(s => !suggestions.some(existing => existing.text?.toLowerCase() === (s.title || s.text)?.toLowerCase())) // Dedupe by text
        .slice(0, 10 - suggestions.length)
        .map(s => ({ ...s, text: s.title || s.text, type: 'api' }));

      suggestions.push(...apiSuggestions);
      sources.api = apiSuggestions.length;
    } catch (error) {
      // Ignore errors for suggestions to avoid disrupting UI
    }
  }

  return { suggestions: sanitizeMediaItems(suggestions).slice(0, 10), sources };
};

// Helper to detect Shorts
export function isShortsLikeVideo(video) {
  if (!video) return false;
  const url = video.url || video.watchUrl || "";
  const duration = video.duration || 0; // Assuming duration is in seconds if number, or we need to parse it

  // Check URL structure
  if (url.includes("/shorts/")) return true;

  // Check duration
  // RELAXED RULE: We do NOT filter simply by duration < 60s anymore.
  // Many punk/grindcore songs or intros are < 60s.
  // We only filter if the URL explicitly says "/shorts/"

  return false;
}

// Retry helper with exponential backoff
const retryRequest = async (requestFn, retries = MAX_RETRIES, delay = RETRY_DELAY) => {
  try {
    return await requestFn();
  } catch (error) {
    // Only retry on 5xx server errors or network issues
    const shouldRetry = !isBrowserOffline() && retries > 0 && (
      error.response?.status >= 500 ||
      error.code === 'ECONNABORTED' ||
      error.code === 'ERR_NETWORK' ||
      error.code === 'NETWORK_ERROR' ||
      (!error.response && error.request)
    );

    if (shouldRetry) {
      await new Promise(resolve => setTimeout(resolve, delay));
      return retryRequest(requestFn, retries - 1, delay * 2); // Exponential backoff
    }
    throw error;
  }
};

export const searchVideos = async (query, maxResults = DEFAULT_VIDEO_RESULTS, options = {}) => {
  const { noCancelPrevious = false } = options;
  const requestedResults = Math.min(maxResults, MAX_BACKEND_RESULTS);
  const cacheKey = `search:${query.toLowerCase()}:${requestedResults}`;

  // Check frontend cache first
  const cached = getCachedSearch(cacheKey);
  if (cached) {
    return cached;
  }

  if (isBrowserOffline()) {
    throw createOfflineError();
  }

  // For interactive searches, cancel previous request
  // For background/recommendation searches, use independent controller
  let controller;
  if (noCancelPrevious) {
    controller = new AbortController();
  } else {
    if (searchController) {
      searchController.abort();
    }
    searchController = new AbortController();
    controller = searchController;
  }

  try {
    const requestSearch = () => retryRequest(() =>
      axios.get(`${API_BASE}/search`, {
        params: { q: query, maxResults: requestedResults },
        timeout: 30000, // Increased from 5s to 30s
        signal: controller.signal,
      })
    );
    const response = noCancelPrevious
      ? await inFlightRequests.run(`videos:${cacheKey}`, requestSearch)
      : await requestSearch();

    const videos = response.data.videos || [];
    const filtered = videos.filter(v => !isShortsLikeVideo(v));

    // Sanitize track data to prevent XSS
    const sanitized = sanitizeTracks(filtered);

    // Store sanitized data in frontend cache
    return setCachedSearch(cacheKey, sanitized);


  } catch (error) {
    if (isBrowserOffline() || error.code === 'OFFLINE') {
      throw createOfflineError();
    }

    // Handle abort
    if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
      throw new Error('CANCELLED');
    }

    // Provide detailed error messages
    if (error.code === 'ECONNABORTED') {
      throw new Error('⏱️ Request timeout - The backend is taking too long to respond. Check your connection.');
    }

    if (isExpectedConnectivityError(error)) {
      throw createConnectivityError();
    }

    console.error('❌ API Error:', {
      message: error.message,
      code: error.code,
      status: error.response?.status,
      data: error.response?.data,
    });

    // Server provided error
    if (error.response?.data) {
      const serverError = error.response.data;

      if (serverError.code === 'YOUTUBE_API_ERROR') {
        if (serverError.reason === 'quotaExceeded') {
          throw new Error('🚫 YouTube API quota exceeded. Please try again tomorrow or use a different API key.');
        }
        if (serverError.details?.includes('API key')) {
          throw new Error('🔑 Invalid YouTube API key. Check backend/.env file.');
        }
        throw new Error(`YouTube API: ${serverError.details || serverError.error}`);
      }

      if (serverError.code === 'TIMEOUT') {
        throw new Error('⏱️ YouTube API timeout - Try again in a moment.');
      }

      if (serverError.code === 'NETWORK_ERROR') {
        throw new Error('🌐 Backend cannot reach YouTube. Check your internet connection.');
      }

      throw new Error(serverError.error || serverError.details || 'Unknown server error');
    }

    // HTTP status errors
    if (error.response?.status === 403) {
      // Check if this is a quota exceeded error
      const serverError = error.response.data;
      if (serverError?.code === 'YOUTUBE_API_ERROR' &&
        serverError?.details?.includes('quota exceeded')) {
        throw new Error('⏸️ YouTube API quota exceeded. Requests will be available again at midnight PT.');
      }
      throw new Error('🚫 Access forbidden - API quota exceeded or invalid key.');
    }

    if (error.response?.status === 429) {
      throw new Error('⏸️ Too many requests - Please wait a moment before trying again.');
    }

    if (error.response?.status === 500) {
      // Log more detailed error information for debugging
      console.error('Backend 500 error details:', error.response.data);
      throw new Error(`⚠️ Backend server error - ${error.response.data?.error || 'Check backend logs for details'}`);
    }

    // Log any other unexpected errors
    console.error('Unexpected API error:', error);
    throw new Error(`Failed to search videos: ${error.message}`);
  }
};

export const searchPlaylists = async (query, maxResults = 10) => {
  if (isBrowserOffline()) {
    throw createOfflineError();
  }

  const controller = new AbortController();
  playlistSearchControllers.add(controller);
  const key = `playlists:${query.toLowerCase()}:${maxResults}`;

  try {
    return await backgroundRequestCache.run(key, async () => {
      const response = await inFlightRequests.run(key, () => retryRequest(() =>
        axios.get(`${API_BASE}/search`, {
          params: { q: query, type: 'playlist', maxResults: maxResults },
          timeout: 30000, // Increased from 5s
          signal: controller.signal,
        })
      ));

      const playlists = response.data.playlists || [];
      return sanitizeMediaItems(playlists);
    });

  } catch (error) {
    if (isBrowserOffline() || error.code === 'OFFLINE') {
      throw createOfflineError();
    }

    if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
      throw new Error('CANCELLED');
    }

    if (isExpectedConnectivityError(error)) {
      throw createConnectivityError();
    }

    // Let callers handle specific errors for better UI feedback
    throw error;
  } finally {
    playlistSearchControllers.delete(controller);
  }
};

export const searchChannels = async (query, maxResults = 10) => {
  const controller = new AbortController();
  const key = `channels:${query.toLowerCase()}:${maxResults}`;

  try {
    return await backgroundRequestCache.run(key, async () => {
      const response = await inFlightRequests.run(key, () => retryRequest(() =>
        axios.get(`${API_BASE}/search`, {
          params: { q: query, type: 'channel', maxResults: maxResults },
          timeout: 5000,
          signal: controller.signal,
        })
      ));

      const channels = response.data.channels || [];
      return sanitizeMediaItems(channels);
    });

  } catch (error) {
    if (!isExpectedConnectivityError(error)) {
      console.error('Channel search error:', error);
    }
    return [];
  }
};

export const getVideoDetails = async (videoId) => {
  try {
    const response = await retryRequest(() =>
      axios.get(`${API_BASE}/video/${videoId}`, {
        timeout: 20000,
      })
    );

    const video = sanitizeTrack(response.data);
    if (isShortsLikeVideo(video)) {
      throw new Error('This video is a Short and cannot be played.');
    }

    return video;
  } catch (error) {
    console.error('Video details error:', error);
    throw new Error('Failed to fetch video details.');
  }
};

export const getRelatedVideos = async (videoId, maxResults = 10) => {
  try {
    const response = await retryRequest(() =>
      axios.get(`${API_BASE}/related/${videoId}`, {
        params: { maxResults: maxResults * 2 },
        timeout: 20000,
      })
    );

    const videos = response.data.videos || [];
    const filtered = videos.filter(v => !isShortsLikeVideo(v));

    // Sanitize track data to prevent XSS
    return sanitizeTracks(filtered.slice(0, maxResults));
  } catch (error) {
    console.error('Related videos error:', error);

    // Handle 403 errors (Forbidden)
    if (error.response?.status === 403) {
      console.warn('Access forbidden when fetching related videos - API key may be invalid or quota exceeded');
      // Check if this is a quota exceeded error
      const serverError = error.response.data;
      if (serverError?.code === 'YOUTUBE_API_ERROR' &&
        serverError?.details?.includes('quota exceeded')) {
        console.warn('YouTube API quota exceeded when fetching related videos');
      }
      // Return empty array to prevent breaking the app
      return [];
    }

    throw new Error('Failed to fetch related videos.');
  }
};

export const getTrendingVideos = async () => {
  try {
    return await backgroundRequestCache.run('trending', async () => {
      const response = await inFlightRequests.run('trending', () =>
        retryRequest(() => axios.get(`${API_BASE}/trending`, { timeout: 15000 }))
      );
      return sanitizeTracks(response.data.videos || []);
    });
  } catch (error) {
    if (!isExpectedConnectivityError(error)) {
      console.error('Failed to fetch trending videos:', error);
    }
    return [];
  }
};

export const getNewReleases = async () => {
  try {
    return await backgroundRequestCache.run('new-releases', async () => {
      const response = await inFlightRequests.run('new-releases', () =>
        retryRequest(() => axios.get(`${API_BASE}/new-releases`, { timeout: 15000 }))
      );
      return sanitizeTracks(response.data.videos || []);
    });
  } catch (error) {
    if (!isExpectedConnectivityError(error)) {
      console.error('Failed to fetch new releases:', error);
    }
    return [];
  }
};


/**
 * Prefetch stream URLs for visible search results (background)
 * This warms the backend cache so first-click is fast
 * @param {string[]} videoIds - Array of video IDs to prefetch
 */
export const prefetchStreamUrls = async (videoIds, quality = 'high') => {
  const ids = Array.isArray(videoIds)
    ? videoIds
      .filter(id => typeof id === 'string' && id.trim() && id !== 'undefined')
      .slice(0, 5)
    : [];

  if (ids.length === 0) return;

  const prefetchKey = `${quality}:${ids.join(',')}`;

  try {
    await streamPrefetchRequests.run(prefetchKey, () =>
      streamPrefetchQueue.run(async () => {
        try {
          await axios.post(`${API_BASE}/resolve-batch`, {
            videoIds: ids,
            quality,
          }, {
            timeout: 30000 // Allow time for resolution
          });
        } catch (error) {
          const message = error?.message || error;
          const log = isExpectedBackgroundPrefetchInterruption(error) ? console.info : console.warn;
          log('[Prefetch] Stream URL prefetch skipped:', message);
        }
      })
    );
  } catch (error) {
    const message = error?.message || error;
    const log = isExpectedBackgroundPrefetchInterruption(error) ? console.info : console.warn;
    log('[Prefetch] Unable to start stream URL prefetch:', message);
  }
};

export const isExpectedBackgroundPrefetchInterruption = (error) => (
  error?.code === 'ECONNABORTED' ||
  error?.code === 'ERR_CANCELED' ||
  error?.name === 'CanceledError' ||
  /timeout|aborted|cancel/i.test(error?.message || '')
);

/**
 * Get the direct stream URL for a video (no fetch)
 * @param {string} videoId 
 * @param {string} quality 
 * @returns {string}
 * 
 * Future enhancement: Add async validation before returning URL
 * - Make this function async
 * - Send HEAD request to validate endpoint is accessible
 * - Cache validation results (5-minute TTL)
 * - Return null or throw if endpoint unavailable
 * Current resilience: Player.jsx retry logic handles failures (Fix #4)
 */
export const getStreamUrl = (videoId, quality = 'high') => {
  const params = appendApiAuthToken(new URLSearchParams({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    quality,
  }));

  return `${API_BASE}/mp3?${params.toString()}`;
};

/**
 * Get audio stream metadata (Legacy/Debug - actual stream is at getStreamUrl)
 * Note: This endpoint currently returns binary audio, so using this with axios 
 * will download the file. Use getStreamUrl for <audio> src.
 */
export const getAudioStream = async (videoId, quality = 'high') => {
  try {
    const response = await retryRequest(() =>
      axios.get(`${API_BASE}/audio/${videoId}`, {
        params: { quality },
        timeout: 10000,
      })
    );

    return response.data;

  } catch (error) {
    console.error('❌ Audio stream error:', error);

    // Handle different types of errors
    if (error.response) {
      // Server responded with error status
      const { status, data } = error.response;

      if (status === 404) {
        const details = data.details || 'May be private, deleted, or region-restricted';
        const videoTitle = data.videoTitle ? `\n\nVideo: ${data.videoTitle}` : '';
        throw new Error(`🚫 Video not available - ${details}${videoTitle}`);
      }

      if (status === 451) {
        throw new Error(`©️ Video unavailable due to copyright restrictions - ${data.details || ''}`);
      }

      if (status === 400) {
        throw new Error(`⚠️ Invalid request - ${data.details || data.error || 'Check video ID'}`);
      }

      if (status === 500) {
        throw new Error(`⚠️ Server error - ${data.details || data.error || 'Try again later'}`);
      }

      throw new Error(`❌ Server error (${status}) - ${data.error || 'Unknown error'}`);
    } else if (error.request) {
      // Network error
      throw new Error('🔌 Network error - Check your connection and try again');
    } else {
      // Other error
      throw new Error(`❌ Unexpected error - ${error.message || 'Unknown error'}`);
    }
  }
};

export const getYouTubePlaylist = async (playlistId) => {
  try {
    const response = await retryRequest(() =>
      axios.get(`${API_BASE}/playlist/${playlistId}`, {
        timeout: 15000,
      })
    );

    const videos = response.data.videos || [];
    const filtered = videos.filter(v => !isShortsLikeVideo(v));

    return {
      title: response.data.title || 'Imported Playlist',
      videos: sanitizeTracks(filtered) // Sanitize track data to prevent XSS
    };
  } catch (error) {
    console.error('Playlist fetch error:', error);
    throw new Error('Failed to fetch playlist.');
  }
};

/**
 * Clean track title and artist name for better lyrics matching
 * @param {string} text - The text to clean
 * @returns {string} - Cleaned text
 */
export const cleanMetadata = (text) => {
  if (!text) return '';
  return text
    .replace(/^(Song|Video|Episode)\s•\s/i, '') // Remove type prefixes like "Song • "
    .split('•')[0] // Remove " • 43M views" etc.
    .split('|')[0] // Remove " | Official Video"
    .replace(/\s*[\[(]\s*(?:official\s*)?(?:music\s*)?(?:lyric\s*)?(?:video|audio|lyrics?|visualizer|mv|hd|4k)[^\])]*[\])]\s*/gi, ' ')
    .replace(/ - Topic$/, '') // Remove " - Topic" from artist names
    .replace(/VEVO$/i, '') // Remove VEVO suffix from channel names
    .replace(/ - ?\d{4}$/, '') // Remove years
    .replace(/Official (Video|Audio|Lyric Video|Music Video)/gi, '')
    .replace(/\s+/g, ' ') // Collapse multiple whitespace
    .trim();
};

const formatLrcTimestamp = (seconds) => {
  const numericSeconds = Number(seconds);
  if (!Number.isFinite(numericSeconds) || numericSeconds < 0) return null;

  const minutes = Math.floor(numericSeconds / 60);
  const remainingSeconds = numericSeconds % 60;
  const paddedMinutes = String(minutes).padStart(2, '0');
  const paddedSeconds = remainingSeconds.toFixed(2).padStart(5, '0');

  return `[${paddedMinutes}:${paddedSeconds}]`;
};

const coerceLyricsText = (value) => {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (Array.isArray(value)) {
    return value
      .map((line) => {
        if (typeof line === 'string') return line;
        if (line && typeof line === 'object') return line.text || line.lyric || line.line || '';
        return String(line);
      })
      .filter(Boolean)
      .join('\n');
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  return '';
};

const coerceSyncedLyrics = (value) => {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return null;

  const lines = value
    .map((line) => {
      if (typeof line === 'string') return line;
      if (!line || typeof line !== 'object') return '';

      const text = line.text || line.lyric || line.line || '';
      const timestamp = formatLrcTimestamp(line.time ?? line.startTime ?? line.seconds);

      return text && timestamp ? `${timestamp}${text}` : '';
    })
    .filter(Boolean);

  return lines.length > 0 ? lines.join('\n') : null;
};

const coerceOptionalText = (value) => {
  if (typeof value === 'string') return value;
  if (value == null) return undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object' && typeof value.name === 'string') return value.name;

  return undefined;
};

export const normalizeLyricsResponse = (payload = {}) => {
  const topLevelPayload = payload && typeof payload === 'object' ? payload : {};
  const nestedPayload = topLevelPayload.data && typeof topLevelPayload.data === 'object'
    ? topLevelPayload.data
    : null;
  const hasTopLevelLyrics = Object.prototype.hasOwnProperty.call(topLevelPayload, 'lyrics')
    || Object.prototype.hasOwnProperty.call(topLevelPayload, 'syncedLyrics');
  const sourcePayload = nestedPayload && !hasTopLevelLyrics
    ? { ...topLevelPayload, ...nestedPayload }
    : topLevelPayload;
  const plainLyrics = sourcePayload.lyrics ?? sourcePayload.plainLyrics;
  const syncedLyrics = sourcePayload.syncedLyrics
    ?? (Array.isArray(sourcePayload.lyrics) ? sourcePayload.lyrics : null);

  return {
    ...sourcePayload,
    lyrics: coerceLyricsText(plainLyrics),
    syncedLyrics: coerceSyncedLyrics(syncedLyrics),
    instrumental: Boolean(sourcePayload.instrumental),
    source: coerceOptionalText(sourcePayload.source),
    footer: coerceOptionalText(sourcePayload.footer),
    resolverVersion: sourcePayload.resolverVersion || LYRICS_CACHE_VERSION,
  };
};

/**
 * Get lyrics for a track using LRCLIB aggregator with YouTube fallback
 * @param {Object} track - Track object with title, artist, album, duration, and id
 * @returns {Promise<{lyrics: string, syncedLyrics: string|null, source: string, instrumental: boolean}>}
 */
export const getLyrics = async (track, options = {}) => {
  const { signal } = options;
  try {
    const rawTitle = track.title || '';
    const rawArtist = track.artist || track.channelTitle || '';

    const trackDuration = Number(track.duration);
    const params = new URLSearchParams({
      track_name: rawTitle,
      artist_name: rawArtist,
      duration: isNaN(trackDuration) ? 0 : Math.round(trackDuration),
      raw_title: rawTitle,
      raw_artist: rawArtist,
    });

    if (track.album) {
      params.append('album_name', track.album);
    }

    // Include video_id for YouTube fallback
    if (track.id && !track.isLocal) {
      params.append('video_id', track.id);
    }

    const response = await retryRequest(() =>
      axios.get(`${API_BASE}/lyrics?${params.toString()}`, {
        timeout: 15000,
        signal, // Pass AbortController signal for cancellation
      }),
      0
    );
    return normalizeLyricsResponse(response.data);
  } catch (error) {
    if (signal?.aborted || error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
      throw error;
    }

    if (error.response?.status === 404) {
      throw new Error('Lyrics not available for this track.');
    }
    if (error.response?.status === 503) {
      throw new Error('Lyrics provider is temporarily unavailable.');
    }
    console.error('Lyrics fetch error:', error);
    throw new Error('Failed to fetch lyrics.');
  }
};

/**
 * Fetch artist biometrics (subscribers, video count) and top tracks
 * @param {string} artistName - The name of the artist to search for
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Object>}
 */
export const getArtistInfo = async (artistName, options = {}) => {
  if (!artistName) return null;
  const url = `${API_BASE}/artist?q=${encodeURIComponent(artistName)}`;
  try {
    const response = await retryRequest(() => axios.get(url, { timeout: 10000, signal: options.signal }));
    if (response.data?.success) {
      const artist = response.data.data || {};
      const videoCount = Number(artist.videoCount);
      const subscribers = typeof artist.subscribers === 'string'
        ? artist.subscribers.trim()
        : null;

      return sanitizeMediaItem({
        ...artist,
        subscribers: subscribers || null,
        videoCount: Number.isFinite(videoCount) && videoCount >= 0 ? videoCount : null,
        fetchedAt: Date.now(),
      });
    }
    return null;
  } catch (error) {
    if (options.signal?.aborted || error.code === 'ERR_CANCELED') {
      return null;
    }
    console.warn('[API] getArtistInfo error:', error.message);
    return null;
  }
};
