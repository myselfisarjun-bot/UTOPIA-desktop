import express from 'express';
import axios from 'axios';
import NodeCache from 'node-cache';
import { video_info } from 'play-dl';
import yts from 'yt-search';
import dotenv from 'dotenv';
import { Innertube, UniversalCache } from 'youtubei.js';
import { validateSearchQuery, validateMaxResults, validateVideoId, validateQuality } from '../utils/validation.js';
import {
  createYoutubeiClient,
  pickThumbnails,
  youtubeiContext,
  musicContext,
} from "../utils/youtubei.js";
import { getLyricsAggregated, LYRICS_RESOLVER_VERSION, summarizeLyricsTelemetry } from "../utils/lrclib.js";
import {
  createLyricsCacheKey,
  LyricsRequestCoordinator,
  LYRICS_NOT_FOUND_TTL_SECONDS,
  LYRICS_PROVIDER_ERROR_TTL_SECONDS,
  LYRICS_SUCCESS_TTL_SECONDS,
} from "../utils/lyricsRequestCoordinator.js";
import { recordSearchLatency, recordError, recordCircuitBreakerTrip, startOperation, endOperation } from '../utils/performanceMetrics.js';
import { resolveStreamUrl } from '../utils/streamUrlCache.js';
import logger from '../utils/logger.js';

const BROWSE_ID_TRENDING = 'FEtrending';
const BROWSE_ID_MUSIC_TRENDING = 'FEmusic_trending';
const DEFAULT_SEARCH_RESULTS = 20;
const MAX_SEARCH_RESULTS = 100;
const YOUTUBE_PLAYLIST_ID_PATTERN = /^(PL|OLAK5uy_|RD|UU|LL|FL|LM|TL|VL)[a-zA-Z0-9_-]{10,}$/;
const MUSIC_SEARCH_INTENT_PATTERN = /\b(song|songs|music|audio|lyric|lyrics|official|album|artist|remix|cover|karaoke|lofi|track|soundtrack|playlist|band|singer|rap|hip[-\s]?hop|edm|pop|rock|jazz|classical)\b/i;

const normalizeMusicSearchQuery = (query) => {
  const normalized = String(query || '').trim().replace(/\s+/g, ' ');

  if (!normalized) {
    return normalized;
  }

  if (normalized.length <= 2 && !MUSIC_SEARCH_INTENT_PATTERN.test(normalized)) {
    return `${normalized} song music`;
  }

  return normalized;
};


// Load environment variables
dotenv.config();

const router = express.Router();
const FILTER_PARAMS = {
  video: "EgIQAQ%3D%3D",
  playlist: "EgIQAw%3D%3D",
};

const isDevelopment = () => process.env.NODE_ENV === 'development';

const devErrorDetails = (error, extra = {}) => (
  isDevelopment()
    ? { details: error.message, ...extra }
    : {}
);

const logRouteInfo = (message, details) => {
  if (details === undefined) {
    logger.info(message);
    return;
  }

  if (details && typeof details === 'object') {
    logger.info(message, details);
    return;
  }

  logger.info(`${message} ${details}`);
};

// Shared Innertube instance for fast search (youtubei.js)
let innertubePromise = null;
const getInnertubeForSearch = async () => {
  if (innertubePromise) return innertubePromise;

  innertubePromise = Innertube.create({
    cache: new UniversalCache(false),
    generate_session_locally: true
  }).catch(err => {
    innertubePromise = null; // Reset on failure so next request can retry
    throw err;
  });

  return innertubePromise;
};

// Support multiple API keys via .env (INNERTUBE_API_KEY, INNERTUBE_API_KEY_1... / YT_API_KEY fallback)
const apiKeys = [
  process.env.INNERTUBE_API_KEY,
  process.env.INNERTUBE_API_KEY_1,
  process.env.INNERTUBE_API_KEY_2,
  process.env.INNERTUBE_API_KEY_3,
  process.env.INNERTUBE_API_KEY_4,
  process.env.INNERTUBE_API_KEY_5,
  // fallback to older var name if present
  process.env.YT_API_KEY,
  process.env.YT_API_KEY_1,
  process.env.YT_API_KEY_2,
  process.env.YT_API_KEY_3,
  process.env.YT_API_KEY_4,
  process.env.YT_API_KEY_5,
].filter(Boolean);

let keyIndex = 0;
const getNextApiKey = () => {
  if (apiKeys.length === 0) return null;
  const key = apiKeys[keyIndex];
  keyIndex = (keyIndex + 1) % apiKeys.length;
  return key;
};

// Reset key index to start from the beginning for each new request
const resetKeyIndex = () => {
  keyIndex = 0;
};

// Execute API request with fallback mechanism
const executeWithFallback = async (apiFunction) => {
  resetKeyIndex(); // Start from the first key for each new request

  for (let i = 0; i < apiKeys.length; i++) {
    const currentKey = getNextApiKey();
    try {
      const result = await apiFunction(currentKey);
      return result;
    } catch (error) {
      logRouteInfo(`[🔄] API key attempt ${i + 1}/${apiKeys.length} failed:`, {
        keyIndex: i,
        error: error.message,
        status: error.response?.status
      });

      // If this is the last key, re-throw the error
      if (i === apiKeys.length - 1) {
        throw error;
      }

      // Check if the error is retryable (quota exceeded, auth error, etc.)
      const isRetryable = error.response?.status === 403 ||
        error.response?.status === 429 ||
        (error.response?.data?.error?.message?.includes('quota') ||
          error.response?.data?.error?.errors?.some(e => e.reason === 'quotaExceeded'));

      // If not retryable, re-throw immediately
      if (!isRetryable) {
        throw error;
      }

      // For retryable errors, continue to the next key
      logRouteInfo(`[⏭️] Retrying with next API key...`);
    }
  }

  throw new Error('All API keys exhausted');
};

// Enhanced caching with NodeCache (TTL: 2 minutes)
const cache = new NodeCache({
  stdTTL: 120, // 2 minutes cache - balanced for responsiveness and freshness
  checkperiod: 60, // Check for expired entries every minute
  useClones: false // Better performance
});

const lyricsCache = new NodeCache({
  stdTTL: 86400,
  checkperiod: 600,
  useClones: false
});
const lyricsCoordinator = new LyricsRequestCoordinator(lyricsCache);

// Circuit breaker for Innertube API - auto-fallback to yt-search after failures
let innertubeFailures = 0;
let innertubeCircuitOpenUntil = 0;
const CIRCUIT_BREAKER_THRESHOLD = 3; // failures before opening circuit
const CIRCUIT_BREAKER_COOLDOWN_MS = 30000; // 30 second cooldown

const isInnertubeCircuitOpen = () => {
  if (Date.now() < innertubeCircuitOpenUntil) {
    return true; // Circuit is open, skip Innertube
  }
  // Circuit cooldown expired, reset state
  if (innertubeCircuitOpenUntil > 0) {
    logRouteInfo('[🔌] Innertube circuit breaker reset - attempting recovery');
    innertubeFailures = 0;
    innertubeCircuitOpenUntil = 0;
  }
  return false;
};

const recordInnertubeFailure = () => {
  innertubeFailures++;
  if (innertubeFailures >= CIRCUIT_BREAKER_THRESHOLD) {
    innertubeCircuitOpenUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
    logRouteInfo(`[⚡] Innertube circuit OPEN - bypassing for ${CIRCUIT_BREAKER_COOLDOWN_MS / 1000}s`);
    recordCircuitBreakerTrip();
  }
};

const recordInnertubeSuccess = () => {
  innertubeFailures = 0;
};

// Track request cancellation
const cancelTokens = new Map();

// Test endpoint to verify routes are working
router.get('/test', (req, res) => {
  res.json({
    status: 'OK',
    message: 'YouTube routes are working!',
    apiKeyConfigured: apiKeys.length > 0,
    timestamp: new Date().toISOString(),
  });
});

// Helper functions for Innertube responses
const parseDurationString = (duration) => {
  if (!duration) return 0;
  // Handles "3:45" or "1:02:03"
  const parts = duration.split(":").map((p) => parseInt(p, 10));
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
};

const parseViewCount = (text = "") => {
  if (!text) return 0;
  const normalized = text.toLowerCase().replace(/views?/g, "").trim();
  const match = normalized.match(/([\d.,]+)\s*([kmb]?)/);
  if (!match) return 0;

  const numberPart = parseFloat(match[1].replace(/,/g, ""));
  if (Number.isNaN(numberPart)) return 0;

  const suffix = match[2];
  const multipliers = { k: 1e3, m: 1e6, b: 1e9 };
  const multiplier = multipliers[suffix] || 1;

  return Math.round(numberPart * multiplier);
};

const isValidPlaylistId = (playlistId) => (
  typeof playlistId === 'string' &&
  playlistId.length <= 80 &&
  YOUTUBE_PLAYLIST_ID_PATTERN.test(playlistId)
);

/**
 * Filter non-music content (vlogs, pranks, etc) while preserving podcasts and short/long music.
 */
const isLikelyMusicOrPodcast = (track) => {
  if (!track) return false;

  const title = (track.title || "").toLowerCase();
  const artist = (track.artist || "").toLowerCase();
  const description = (track.description || "").toLowerCase();

  // 1. POSITIVE SIGNALS (Always allow)
  const isTopicChannel = artist.includes("- topic");
  const isVevo = artist.includes("vevo");
  const isPodcast = title.includes("podcast") || artist.includes("podcast") || description.includes("podcast");
  const musicExplicit = title.includes("music video") || title.includes("official audio") || title.includes("official video");

  if (isTopicChannel || isVevo || isPodcast || musicExplicit) return true;

  // 2. NEGATIVE SIGNALS (Block these unless they have a positive signal)
  const blacklistedTerms = [
    "prank", "funny", "challenge", "vlog", "blog", "reaction",
    "gaming", "gameplay", "walkthrough", "tutorial", "unboxing",
    "review", "rant", "conspiracy", "news", "politics"
  ];

  const hasBlacklistedTerm = blacklistedTerms.some(term =>
    title.includes(term) || description.includes(term)
  );

  // If it has a blacklisted term and wasn't saved by a positive signal, filter it
  if (hasBlacklistedTerm) {
    // Special exemption: Parody songs or music-related reviews
    if (title.includes("song") || title.includes("remix") || title.includes("cover") || title.includes("lyrics")) {
      return true;
    }
    return false;
  }

  // 3. DURATION HEURISTIC
  // Extremely long videos (> 3 hours) that aren't podcasts or don't say "mix/album" are suspicious
  if (track.duration > 10800) { // 3 hours
    const isLikelyMusicArchive = title.includes("mix") || title.includes("full album") || title.includes("compilation") || title.includes("ost");
    if (!isLikelyMusicArchive && !isPodcast) return false;
  }

  // 4. SHORTS AND HASHTAG SPAM FILTER (FIX: catch YouTube Shorts)
  // STRICTER: Hard block any video with #short or #shorts in title
  if (title.includes("#short") || title.includes("#shorts") || title.includes("#tiktok")) {
    return false;
  }

  const hasExcessiveHashtags = (title.match(/#/g) || []).length >= 3;
  const isSubscriberBegging = title.includes("subscribe") && (title.includes("channel") || title.includes("like"));

  if (hasExcessiveHashtags && !title.includes("official") && !title.includes("lyric")) {
    return false;
  }

  if (isSubscriberBegging) return false;

  return true;
};

// Helper to find video renderers recursively in the response structure
const findVideoRenderers = (obj, depth = 0) => {
  if (!obj || depth > 20) return [];
  let found = [];

  // Check if this object looks like a list of items
  if (Array.isArray(obj)) {
    obj.forEach(item => {
      found = [...found, ...findVideoRenderers(item, depth + 1)];
    });
    return found;
  }

  if (typeof obj === 'object') {
    // Direct match
    if (obj.playlistVideoRenderer) return [obj.playlistVideoRenderer];
    if (obj.musicResponsiveListItemRenderer) return [obj.musicResponsiveListItemRenderer];
    if (obj.compactVideoRenderer) return [obj.compactVideoRenderer];
    if (obj.videoRenderer) return [obj.videoRenderer];
    if (obj.playlistPanelVideoRenderer) return [obj.playlistPanelVideoRenderer];
    if (obj.automixPreviewVideoRenderer?.content?.automixPreviewVideoRenderer) return [obj.automixPreviewVideoRenderer.content.automixPreviewVideoRenderer];

    // Search deeper
    for (const key of Object.keys(obj)) {
      // Optimization: skip large non-structural text/binary fields
      if (key === 'accessibility' || key === 'trackingParams' || key === 'thumbnail') continue;

      found = [...found, ...findVideoRenderers(obj[key], depth + 1)];
    }
  }
  return found;
};

const mapMusicRenderer = (mr) => {
  if (!mr) return null;
  const flexColumns = mr.flexColumns || [];
  const title = flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map(r => r.text).join('') || 'Unknown title';
  const artist = flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map(r => r.text).join('') || 'Unknown artist';

  const videoId = mr.playlistItemData?.videoId ||
    mr.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    mr.navigationEndpoint?.watchEndpoint?.videoId;

  if (!videoId) return null;

  // Extract thumbnails properly
  const { high, mid } = pickThumbnails(mr.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || mr.thumbnail?.thumbnails || []);

  // Helper to check text for duration format - more robust regex  
  const isDuration = (text) => text && /^(\d+:)?\d+:\d+$/.test(String(text).replace(/\s/g, ''));

  // Attempt to extract duration from multiple sources
  let duration =
    Number(mr.lengthSeconds) ||
    parseDurationString(
      mr.lengthText?.simpleText ||
      mr.lengthText?.runs?.map(r => r.text).join('')
    );

  // Check flex columns (often contains duration in 2nd or 3rd column for songs)
  if (!duration) {
    for (let i = 0; i < flexColumns.length; i++) {
      const col = flexColumns[i];
      const renderer = col?.musicResponsiveListItemFlexColumnRenderer;
      if (!renderer) continue;

      const runs = renderer.text?.runs || [];
      // In YTM, duration is often the LAST run in one of the columns
      if (runs.length > 0) {
        const lastRunText = runs[runs.length - 1].text?.trim();
        if (isDuration(lastRunText)) {
          duration = parseDurationString(lastRunText);
          if (duration > 0) break;
        }
      }

      // Check all runs just in case
      for (const run of runs) {
        const text = run.text?.trim();
        if (isDuration(text)) {
          duration = parseDurationString(text);
          break;
        }
      }
      if (duration > 0) break;
    }
  }

  // NEW: Check for duration in secondary columns or hidden fields
  if (!duration && mr.flexColumns?.length > 2) {
    // Sometimes YTM has duration in the third column
    const thirdCol = mr.flexColumns[2]?.musicResponsiveListItemFlexColumnRenderer;
    const text = thirdCol?.text?.runs?.map(r => r.text).join('') || thirdCol?.text?.simpleText;
    if (isDuration(text)) {
      duration = parseDurationString(text);
    }
  }

  // Check fixed columns (YouTube Music often puts duration here)
  if (!duration && mr.fixedColumns) {
    for (const col of mr.fixedColumns) {
      const renderer = col?.musicResponsiveListItemFixedColumnRenderer;
      if (!renderer) continue;

      const simpleText = renderer.text?.simpleText;
      if (isDuration(simpleText)) {
        duration = parseDurationString(simpleText);
        break;
      }

      const runs = renderer.text?.runs || [];
      for (const run of runs) {
        const text = run.text?.trim();
        if (isDuration(text)) {
          duration = parseDurationString(text);
          break;
        }
      }
      if (duration > 0) break;
    }
  }

  // ULTIMATE FALLBACK: Check if duration is hidden in the artist/description string
  // (e.g., "Song • Alex Warren • 3:45")
  if (!duration && artist) {
    const parts = artist.split('•').map(p => p.trim());
    for (const part of parts) {
      if (isDuration(part)) {
        duration = parseDurationString(part);
        break;
      }
    }
  }

  // Check thumbnail overlays for duration badge
  if (!duration && mr.thumbnailOverlays) {
    for (const overlay of mr.thumbnailOverlays) {
      const timeRenderer = overlay.thumbnailOverlayTimeStatusRenderer;
      if (timeRenderer && timeRenderer.style !== "LIVE") {
        const timeText =
          timeRenderer.text?.simpleText ||
          timeRenderer.text?.runs?.map(r => r.text).join('');
        if (isDuration(timeText)) {
          duration = parseDurationString(timeText);
          break;
        }
      }
    }
  }

  // Check accessibility data in overlay (often contains duration as "X minutes Y seconds")
  if (!duration && mr.overlay?.musicItemThumbnailOverlayRenderer?.content) {
    const content = mr.overlay.musicItemThumbnailOverlayRenderer.content;
    const accessLabel = content.musicPlayButtonRenderer?.accessibilityPlayData?.accessibilityData?.label;
    if (accessLabel) {
      const durationMatch = accessLabel.match(/(\d+)\s*minutes?\s*(\d+)?\s*seconds?/i);
      if (durationMatch) {
        const mins = parseInt(durationMatch[1], 10) || 0;
        const secs = parseInt(durationMatch[2], 10) || 0;
        duration = mins * 60 + secs;
      }
    }
  }

  // Deep recursive search as last resort
  if (!duration) {
    const findDuration = (obj, depth = 0) => {
      if (!obj || depth > 15) return null; // Increased depth
      if (typeof obj === 'string') {
        const trimmed = obj.trim().replace(/\s/g, '');
        if (/^(\d+:)?\d+:\d+$/.test(trimmed) && trimmed.length < 10) return trimmed;
      }
      if (typeof obj === 'number' && obj > 0 && obj < 100000) {
        // If we find a number that could be seconds in a field that might be duration
        return null; // Don't guess numbers unless we are sure of the key
      }
      if (typeof obj === 'object') {
        // Prioritize known duration-related keys
        const priorityKeys = ['lengthText', 'lengthSeconds', 'duration', 'simpleText', 'label', 'text'];
        for (const key of priorityKeys) {
          if (obj[key]) {
            const res = findDuration(obj[key], depth + 1);
            if (res) return res;
          }
        }
        for (const key in obj) {
          if (priorityKeys.includes(key)) continue;
          const res = findDuration(obj[key], depth + 1);
          if (res) return res;
        }
      }
      return null;
    };
    const found = findDuration(mr);
    if (found) {
      logRouteInfo(`[DEBUG] Found duration via recursive search for ${videoId}: ${found}`);
      duration = parseDurationString(found);
    }
  }

  // Determine if this is a LIVE stream
  // Only mark as live if we have explicit indicators from the API, NOT just from title
  const hasLiveBadge =
    mr.badges?.some(b =>
      b.musicInlineBadgeRenderer?.accessibilityData?.accessibilityData?.label?.toLowerCase() === "live" ||
      b.liveBadgeRenderer ||
      b.liveBroadcastStatRenderer
    ) ||
    mr.thumbnailOverlays?.some(o =>
      o.thumbnailOverlayTimeStatusRenderer?.style === "LIVE"
    );

  // Only consider title-based detection if duration is 0 AND title explicitly says LIVE
  const titleIndicatesLive = /\bLIVE\b.*24\/7|\[LIVE\]|\bLIVE STREAM\b/i.test(title);

  const isLive = hasLiveBadge || (duration === 0 && titleIndicatesLive);

  return {
    id: videoId,
    title,
    artist,
    thumbnail: high || mid,
    thumbnailHigh: high || mid,
    description: '',
    publishedAt: null,
    duration,
    isLive,
    viewCount: 0,
    likeCount: null,
  };
};

const mapVideoRenderer = (vr) => {
  if (vr.flexColumns || vr.musicResponsiveListItemFlexColumnRenderer) {
    return mapMusicRenderer(vr);
  }
  if (!vr?.videoId) return null;
  const { high, mid } = pickThumbnails(vr.thumbnail?.thumbnails || []);
  const title =
    vr.title?.runs?.map((r) => r.text).join("") ||
    vr.title?.simpleText ||
    "Unknown title";
  const artist =
    vr.ownerText?.runs?.[0]?.text ||
    vr.longBylineText?.runs?.[0]?.text ||
    vr.shortBylineText?.runs?.[0]?.text ||
    "Unknown artist";

  // Enhanced duration extraction - check multiple sources
  let duration =
    Number(vr.lengthSeconds) ||
    parseDurationString(
      vr.lengthText?.simpleText ||
      vr.lengthText?.runs?.map((r) => r.text).join("")
    );

  // Check thumbnailOverlays for duration (common location in YouTube responses)
  if (!duration && vr.thumbnailOverlays) {
    for (const overlay of vr.thumbnailOverlays) {
      const timeRenderer = overlay.thumbnailOverlayTimeStatusRenderer;
      if (timeRenderer && timeRenderer.style !== "LIVE") {
        const durationText =
          timeRenderer.text?.simpleText ||
          timeRenderer.text?.runs?.map(r => r.text).join("");
        if (durationText) {
          duration = parseDurationString(durationText);
          if (duration > 0) break;
        }
      }
    }
  }

  // Fallback: Check for duration in title or description if it's missing (rare but happens)
  if (!duration && (vr.title?.simpleText || vr.title?.runs?.[0]?.text)) {
    const title = vr.title?.simpleText || vr.title?.runs?.[0]?.text;
    const match = title.match(/\[(\d+:\d+)\]/);
    if (match) duration = parseDurationString(match[1]);
  }

  // Enhanced isLive detection
  const isLive =
    vr.badges?.some(
      (b) =>
        b.metadataBadgeRenderer?.label === "LIVE" ||
        b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_LIVE_NOW"
    ) ||
    vr.thumbnailOverlays?.some(
      (o) => o.thumbnailOverlayTimeStatusRenderer?.style === "LIVE"
    ) ||
    // Also check for live text indicators
    vr.viewCountText?.runs?.some(r => r.text?.toLowerCase().includes("watching")) ||
    (duration === 0 && vr.lengthText?.simpleText?.toLowerCase() === "live");

  return {
    id: vr.videoId,
    title,
    artist,
    thumbnail: high || mid,
    thumbnailHigh: high || mid,
    description: vr.descriptionSnippet?.runs?.map((r) => r.text).join("") || "",
    publishedAt: vr.publishedTimeText?.simpleText,
    duration,
    isLive,
    viewCount: parseViewCount(
      vr.viewCountText?.simpleText || vr.shortViewCountText?.simpleText
    ),
    likeCount: null,
  };
};


const mapPlaylistRenderer = (pr) => {
  if (!pr?.playlistId) return null;
  const { high, mid } = pickThumbnails(pr.thumbnails?.[0]?.thumbnails || []);
  const title =
    pr.title?.runs?.map((r) => r.text).join("") ||
    pr.title?.simpleText ||
    "Playlist";
  return {
    id: pr.playlistId,
    title,
    artist: pr.shortBylineText?.runs?.[0]?.text || "Unknown creator",
    thumbnail: high || mid,
    thumbnailHigh: high || mid,
    description: pr.description?.simpleText,
    publishedAt: null,
    itemCount:
      parseInt(
        pr.videoCount || pr.videoCountShortText?.simpleText || 0,
        10
      ) || -1,
    isPlaylist: true,
  };
};

const extractSearchResults = (data, type) => {
  const videos = [];
  const playlists = [];
  let continuationToken = null;

  // Handle multiple possible response structures from YouTube Innertube
  let sections = [];

  // DEBUG: Log top-level structure to find continuation
  const findContinuation = (obj, path = '') => {
    if (!obj || typeof obj !== 'object') return null;
    for (const key of Object.keys(obj)) {
      if (key === 'continuation' && typeof obj[key] === 'string' && obj[key].length > 20) {
        logRouteInfo(`[🔑 Continuation found at: ${path}.${key}]`);
        return obj[key];
      }
      if (key === 'nextContinuationData' || key === 'continuationEndpoint') {
        const token = obj[key]?.continuation || obj[key]?.continuationCommand?.token;
        if (token) {
          logRouteInfo(`[🔑 Continuation found at: ${path}.${key}]`);
          return token;
        }
      }
    }
    // Recursively search (limit depth)
    if (path.split('.').length < 8) {
      for (const key of Object.keys(obj)) {
        if (typeof obj[key] === 'object' && obj[key] !== null) {
          const found = findContinuation(obj[key], `${path}.${key}`);
          if (found) return found;
        }
      }
    }
    return null;
  };

  // Try various paths where results might be located
  if (data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents) {
    sections = data.contents.tabbedSearchResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents;
    // Extract continuation token
    const continuations = data.contents.tabbedSearchResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.continuations;
    continuationToken = continuations?.[0]?.nextContinuationData?.continuation || null;
  } else if (data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents) {
    sections = data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents;
    const continuations = data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.continuations;
    continuationToken = continuations?.[0]?.nextContinuationData?.continuation || null;
  } else if (data?.contents?.sectionListRenderer?.contents) {
    sections = data.contents.sectionListRenderer.contents;
    const continuations = data.contents.sectionListRenderer.continuations;
    continuationToken = continuations?.[0]?.nextContinuationData?.continuation || null;
  } else if (Array.isArray(data?.contents)) {
    sections = data.contents;
  } else if (data?.contents) {
    // If contents exists but is not an array, try to extract items directly
    sections = [data.contents];
  }

  // Fallback: If no continuation found, search recursively
  if (!continuationToken) {
    continuationToken = findContinuation(data);
  }

  // Also check for continuation in continuationContents (for paginated requests)
  if (data?.continuationContents?.musicShelfContinuation) {
    const shelf = data.continuationContents.musicShelfContinuation;
    sections = [{ musicShelfRenderer: { contents: shelf.contents } }];
    continuationToken = shelf.continuations?.[0]?.nextContinuationData?.continuation || null;
  } else if (data?.continuationContents?.sectionListContinuation) {
    sections = data.continuationContents.sectionListContinuation.contents || [];
    continuationToken = data.continuationContents.sectionListContinuation.continuations?.[0]?.nextContinuationData?.continuation || null;
  }

  // Ensure sections is always an array
  if (!Array.isArray(sections)) {
    logRouteInfo('[⚠️] sections is not an array, attempting to parse:', typeof sections);
    sections = [];
  }

  // Check sections for continuationItemRenderer (pagination token at end of results)
  for (const section of sections) {
    if (section?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
      continuationToken = section.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
      logRouteInfo('[🔑 Found continuation in continuationItemRenderer]');
    }
    // Also check within itemSectionRenderer contents
    if (section?.itemSectionRenderer?.contents) {
      for (const item of section.itemSectionRenderer.contents) {
        if (item?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
          continuationToken = item.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
          logRouteInfo('[🔑 Found continuation in itemSectionRenderer]');
        }
      }
    }
  }

  for (const section of sections) {
    // Try multiple paths for items within each section
    let items = [];

    if (section?.itemSectionRenderer?.contents) {
      items = section.itemSectionRenderer.contents;
    } else if (section?.musicShelfRenderer?.contents) {
      items = section.musicShelfRenderer.contents;
      // Check for continuation in musicShelfRenderer
      if (!continuationToken && section.musicShelfRenderer.continuations) {
        continuationToken = section.musicShelfRenderer.continuations[0]?.nextContinuationData?.continuation || null;
      }
    } else if (Array.isArray(section?.contents)) {
      items = section.contents;
    } else if (section?.contents) {
      items = [section.contents];
    }

    // Ensure items is always an array
    if (!Array.isArray(items)) {
      items = [];
    }

    // Specialized check for musicCardShelfRenderer (Top Result in YouTube Music)
    if (section?.musicCardShelfRenderer) {
      const cardContents = section.musicCardShelfRenderer.contents || [];
      cardContents.forEach(c => {
        if (c.musicResponsiveListItemRenderer) {
          const mapped = mapMusicRenderer(c.musicResponsiveListItemRenderer);
          if (mapped && isLikelyMusicOrPodcast(mapped)) videos.push(mapped);
        }
      });
    }

    for (const item of items) {
      if (type === "playlist" && item.playlistRenderer) {
        const mapped = mapPlaylistRenderer(item.playlistRenderer);
        if (mapped) playlists.push(mapped);
      } else if (item.videoRenderer) {
        const mapped = mapVideoRenderer(item.videoRenderer);
        if (mapped && isLikelyMusicOrPodcast(mapped)) videos.push(mapped);
      } else if (item.compactVideoRenderer) {
        const mapped = mapVideoRenderer(item.compactVideoRenderer);
        if (mapped && isLikelyMusicOrPodcast(mapped)) videos.push(mapped);
      } else if (item.musicResponsiveListItemRenderer) {
        // Handle YouTube Music style results
        const mapped = mapMusicRenderer(item.musicResponsiveListItemRenderer);
        if (mapped && isLikelyMusicOrPodcast(mapped)) videos.push(mapped);
      }
    }
  }

  return { videos, playlists, continuationToken };
};







/**
 * GET /api/youtube/trending
 * Fetches trending videos with robust fallbacks
 */
router.get('/trending', async (req, res) => {
  const requestId = Date.now().toString();
  logRouteInfo(`[🔥 ${requestId}] Trending request`);

  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const cacheKey = `trending:music:${limit}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      logRouteInfo(`[💾 ${requestId}] Cache HIT for trending`);
      return res.json(cached);
    }

    const yt = await getInnertubeForSearch();
    let videos = [];
    let method = 'none';

    // Strategy 1: getTrending()
    try {
      logRouteInfo(`[🔥 ${requestId}] Attempting strategy 1: getTrending()`);
      const trending = await yt.getTrending();

      // Handle "Now" section or specific music section if available
      if (trending.videos && trending.videos.length > 0) {
        videos = trending.videos;
        method = 'getTrending';
      } else if (trending.sections) {
        // Try to find a section with items
        for (const section of trending.sections) {
          if (section.contents && section.contents.length > 0) {
            videos = [...videos, ...section.contents];
          }
        }
        if (videos.length > 0) method = 'getTrending-sections';
      }
    } catch (err) {
      console.warn(`[🔥 ${requestId}] getTrending failed:`, err.message);
    }

    // Strategy 2: browse('FEmusic_trending') / 'FEtrending'
    if (videos.length === 0) {
      try {
        logRouteInfo(`[🔥 ${requestId}] Attempting strategy 2: browse('FEmusic_trending')`);
        const browse = await yt.browse(BROWSE_ID_MUSIC_TRENDING);
        if (browse.sections) {
          for (const section of browse.sections) {
            if (section.contents && section.contents.length > 0) {
              videos = [...videos, ...section.contents];
            }
          }

          // Pagination for Trending
          let currentFeed = browse;
          const limit = Math.min(parseInt(req.query.limit) || 50, 100); // Need limit here locally if using it before header definition?
          // Actually limit is defined above at line 753 (in previous edits).

          while (videos.length < limit && currentFeed.has_continuation) {
            try {
              logRouteInfo(`[🔥 ${requestId}] Fetching trending continuation... (Current: ${videos.length})`);
              const nextFeed = await currentFeed.getContinuation();
              if (nextFeed.sections) {
                for (const section of nextFeed.sections) {
                  if (section.contents && section.contents.length > 0) {
                    videos = [...videos, ...section.contents];
                  }
                }
              }
              currentFeed = nextFeed;
            } catch (contErr) {
              console.warn(`[🔥 ${requestId}] Trending continuation failed:`, contErr.message);
              break;
            }
          }

          if (videos.length > 0) method = 'browse-music-trending';
        }
      } catch (err) {
        console.warn(`[🔥 ${requestId}] browse Music Trending failed:`, err.message);
        // Sub-Strategy 2b: FEtrending
        try {
          const browseGeneral = await yt.browse(BROWSE_ID_TRENDING);
          if (browseGeneral.sections) {
            // Usually the first section is "Now"
            if (browseGeneral.sections[0]?.contents) {
              videos = browseGeneral.sections[0].contents;
              method = 'browse-general-trending';
            }
          }
        } catch (err2) {
          console.warn(`[🔥 ${requestId}] browse General Trending failed:`, err2.message);
        }
      }
    }

    // Strategy 3: Search fallback
    if (videos.length === 0) {
      logRouteInfo(`[🔥 ${requestId}] Attempting strategy 3: Search fallback`);
      const search = await yt.search('Trending Music', { type: 'video' });
      if (search.videos) {
        videos = search.videos;
        method = 'search-fallback';

        // Pagination for Search Fallback
        let currentSearch = search;
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);

        while (videos.length < limit && currentSearch.has_continuation) {
          try {
            logRouteInfo(`[🔥 ${requestId}] Fetching search continuation... (Current: ${videos.length})`);
            const nextSearch = await currentSearch.getContinuation();
            if (nextSearch.videos) {
              videos.push(...nextSearch.videos);
            }
            currentSearch = nextSearch;
          } catch (err) {
            console.warn(`[🔥 ${requestId}] Search continuation failed:`, err.message);
            break;
          }
        }
      }
    }

    // Sanitize and map results
    const sanitized = [];
    for (const item of videos) {
      // Check if it's a known renderer type and map it
      let mapped = null;
      if (item.musicResponsiveListItemRenderer) mapped = mapMusicRenderer(item.musicResponsiveListItemRenderer);
      else if (item.videoRenderer) mapped = mapVideoRenderer(item.videoRenderer);
      else if (item.compactVideoRenderer) mapped = mapVideoRenderer(item.compactVideoRenderer);
      else if (item.playlistVideoRenderer) mapped = mapVideoRenderer(item.playlistVideoRenderer);

      // Sometimes raw items from InnerTube browse don't have the wrapper key if iterated directly,
      // they might be the renderer itself.
      if (!mapped && (item.title || item.videoId || item.id || item.video_id)) {
        // It might be a direct object. Let's try to map it manually or create a basic object
        mapped = {
          id: item.videoId || item.id || item.video_id,
          title: item.title?.text || item.title,
          artist: item.author?.name || item.short_byline?.text || 'Unknown',
          thumbnail: item.thumbnails?.[0]?.url || item.thumbnail?.thumbnails?.[0]?.url || item.best_thumbnail?.url || null,
          duration: typeof item.duration === 'number' ? item.duration : (item.duration?.seconds || 0),
          views: item.view_count?.text || item.short_view_count?.text,
        };
      }

      if (mapped && (mapped.id || mapped.videoId)) {
        // Ensure ID property
        if (!mapped.id) mapped.id = mapped.videoId;
        sanitized.push(mapped);
      }
    }

    // const limit = Math.min(parseInt(req.query.limit) || 50, 100); // Already defined at top

    const finalResults = sanitizeTracks(sanitized.filter(v => isValidMusicContent(v)).slice(0, limit));

    // Cache for 1 hour if we got good results
    if (finalResults.length > 0) {
      cache.set(cacheKey, { videos: finalResults, method, timestamp: Date.now() }, 3600);
    }

    res.json({
      videos: finalResults,
      source: method,
      count: finalResults.length
    });

  } catch (error) {
    console.error(`[🔥 ${requestId}] Trending error:`, error);
    res.status(500).json({
      error: 'Failed to fetch trending',
      ...devErrorDetails(error)
    });
  }
});

/**
 * GET /api/youtube/new-releases
 * Fetches new music releases
 */
router.get('/new-releases', async (req, res) => {
  const requestId = Date.now().toString();
  logRouteInfo(`[🆕 ${requestId}] New Releases request`);

  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const cacheKey = `new-releases:${limit}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const yt = await getInnertubeForSearch();
    let videos = [];
    let method = 'none';

    // Strategy 1: Curated New Releases (YouTube Music Browse) - High Quality & Regional
    try {
      // Try the official "New Releases" page (Songs)
      const results = await yt.browse('FEmusic_new_releases');

      // Extract videos from the browse response
      // Structure varies: usually tabs -> items or contents -> items
      // We look for 'musicResponsiveListItemRenderer' or 'gridVideoRenderer'
      // We will assume 'results' is a parsed object from simple-innertube or raw
      // Since specific structure navigation is complex, let's look for known renderers in the response data.

      // If using youtubei.js `browse`, it returns a parsed object.
      // We need to find the sections.
      if (results?.sections) {
        // Iterate sections to find items
        for (const section of results.sections) {
          if (section.items) {
            videos.push(...section.items);
          }
        }

        // Pagination: Fetch more if limit not reached
        let currentFeed = results;
        while (videos.length < limit && currentFeed.has_continuation) {
          try {
            logRouteInfo(`[🆕 ${requestId}] Fetching continuation... (Current: ${videos.length}, Target: ${limit})`);
            const nextFeed = await currentFeed.getContinuation();
            if (nextFeed.sections) {
              for (const section of nextFeed.sections) {
                if (section.items) videos.push(...section.items);
              }
            } else if (nextFeed.items) {
              videos.push(...nextFeed.items);
            }
            currentFeed = nextFeed;
          } catch (contErr) {
            console.warn(`[🆕 ${requestId}] Continuation fetch failed:`, contErr.message);
            break;
          }
        }
      }
      // Depending on the version of youtubei.js, it might be in different props.
      // Safest is to rely on our previous fallback if this specific browse parsing fails,
      // OR let's standardise on the safer Search fallback for now if we can't easily parse browse
      // without extensive trial/error on this specific version.

      // ACTUALLY: The user wants "Intelligence". The Search fallback was "dumb".
      // Let's rely on `yt.getMusicNewReleases()` if available? No, youtubei.js might not have it exposed directly on the root object in this version.

      // Let's use a "Refined Search" as a safer, easier-to-maintain implementation that IS 'intelligent'
      // Search "New Music" but WITHOUT 'upload_date' sort (which gives junk).
      // Instead, use default sort (Relevance) + "Song" type if possible, or filtered keywords.
      // Or search "New Songs [Current Year]"

      // WAIT, the "browse" ID is definitely superior if we can map it.
      // Let's try to map the browse results simply.
      if (videos.length > 0) {
        method = 'browse-new-releases';
      } else {
        throw new Error("No items found in New Releases browse");
      }

    } catch (err) {
      console.warn(`[🆕 ${requestId}] New Releases browse failed, falling back to refined search:`, err.message);

      // Strategy 2: Refined Search (Intelligent Fallback)
      // Do NOT use 'upload_date' sort (too spammy). Use Relevance.
      // Filter for "Official" to ensure quality.
      const currentYear = new Date().getFullYear();
      const searchTerms = `New Music ${currentYear} official`; // e.g. "New Music 2026 official"

      const search = await yt.search(searchTerms, { type: 'video' });
      if (search.videos) {
        videos = search.videos;
        method = 'search-refined-quality';

        // Pagination for Search
        let currentSearch = search;
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);

        while (videos.length < limit && currentSearch.has_continuation) {
          try {
            logRouteInfo(`[🆕 ${requestId}] Fetching search continuation... (Current: ${videos.length})`);
            const nextSearch = await currentSearch.getContinuation();
            if (nextSearch.videos) {
              videos.push(...nextSearch.videos);
            }
            currentSearch = nextSearch;
          } catch (err) {
            console.warn(`[🆕 ${requestId}] Search continuation failed:`, err.message);
            break;
          }
        }
      }
    }

    // Sanitize
    const sanitized = [];
    for (const item of videos) {
      let mapped = null;
      if (item.videoRenderer) mapped = mapVideoRenderer(item.videoRenderer);
      else if (item.compactVideoRenderer) mapped = mapVideoRenderer(item.compactVideoRenderer);

      // Fallback for parsed objects
      if (!mapped && (item.title || item.videoId || item.id || item.video_id)) {
        mapped = {
          id: item.videoId || item.id || item.video_id,
          title: item.title?.text || item.title,
          artist: item.author?.name || item.short_byline?.text || 'Unknown',
          thumbnail: item.thumbnails?.[0]?.url || item.thumbnail?.thumbnails?.[0]?.url || item.best_thumbnail?.url || null,
          duration: typeof item.duration === 'number' ? item.duration : (item.duration?.seconds || 0),
          views: item.view_count?.text || item.short_view_count?.text,
        };
      }

      if (mapped && mapped.id) sanitized.push(mapped);
    }

    // const limit = Math.min(parseInt(req.query.limit) || 50, 100); // Already defined at top

    const finalResults = sanitizeTracks(sanitized.filter(v => isValidMusicContent(v)).slice(0, limit));

    if (finalResults.length > 0) {
      cache.set(cacheKey, { videos: finalResults, method, timestamp: Date.now() }, 3600);
    }

    res.json({
      videos: finalResults,
      source: method,
      count: finalResults.length
    });

  } catch (error) {
    console.error(`[🆕 ${requestId}] New Releases error:`, error);
    res.status(500).json({
      error: 'Failed to fetch new releases',
      ...devErrorDetails(error)
    });
  }
});

// Search for videos
router.get('/search', async (req, res) => {
  const requestId = Date.now().toString();
  const searchStart = Date.now();
  logRouteInfo(`[🔍 ${requestId}] Search request:`, req.query);
  startOperation('pendingSearches');

  try {
    let query, maxResults;
    try {
      query = validateSearchQuery(req.query.q);
      maxResults = validateMaxResults(
        req.query.maxResults,
        Math.min(DEFAULT_SEARCH_RESULTS, 100),
        Math.min(MAX_SEARCH_RESULTS, 150)
      );
    } catch (validationError) {
      return res.status(400).json({
        error: 'Invalid input',
        details: validationError.message
      });
    }

    const type = req.query.type === "playlist" ? "playlist" : (req.query.type === "channel" ? "channel" : "video");
    const lookupQuery = type === 'video' ? normalizeMusicSearchQuery(query) : query;
    logRouteInfo(`[🔍 ${requestId}] Search request: "${query}" (${type}) - requesting ${maxResults} results`);
    if (lookupQuery !== query) {
      logRouteInfo(`[🎵 ${requestId}] Using music-focused lookup for ambiguous query: "${lookupQuery}"`);
    }
    const cacheKey = `search:${query.toLowerCase()}:${maxResults}:${type}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      logRouteInfo(`[💾 ${requestId}] Cache HIT for: "${query}" (${type})`);
      recordSearchLatency(query, true, Date.now() - searchStart, false, (cached.videos?.length || 0) + (cached.playlists?.length || 0) + (cached.channels?.length || 0));
      endOperation('pendingSearches');
      return res.json(cached);
    }

    let results = { videos: [], playlists: [], channels: [] };
    let usedInnertube = false;

    // 1. Try fast Innertube search using youtubei.js built-in method
    const circuitOpen = isInnertubeCircuitOpen();
    if (!circuitOpen) {
      try {
        logRouteInfo(`[🚀 ${requestId}] Fast Innertube search for: "${lookupQuery}" (${type})`);
        const yt = await getInnertubeForSearch();

        const searchResults = await yt.search(lookupQuery, {
          type: type === 'playlist' ? 'playlist' : (type === 'channel' ? 'channel' : 'video')
        });

        if (type === 'channel' && searchResults.channels && searchResults.channels.length > 0) {
          results.channels = searchResults.channels.slice(0, maxResults).map(c => {
            // Extract channel info from youtubei.js response
            const channelId = c.id || c.author?.id || c.channel_id;

            // Title extraction
            let name = 'Unknown Channel';
            if (typeof c.author === 'string') {
              name = c.author;
            } else if (c.author?.name) {
              name = c.author.name;
            } else if (c.name) {
              name = c.name;
            } else if (c.title?.text) {
              name = c.title.text;
            }

            // Thumbnail extraction
            let thumbnail = '';
            if (c.author?.thumbnails?.[0]?.url) {
              thumbnail = c.author.thumbnails[c.author.thumbnails.length - 1]?.url || c.author.thumbnails[0].url;
            } else if (c.thumbnails?.[0]?.url) {
              thumbnail = c.thumbnails[c.thumbnails.length - 1]?.url || c.thumbnails[0].url;
            }

            // Subscriber count
            let subscriberCount = c.subscriber_count?.text || c.video_count?.text || '';

            return {
              id: channelId,
              title: name,
              name: name,
              thumbnail: thumbnail,
              thumbnailHigh: thumbnail,
              subscriberCount: subscriberCount,
              isChannel: true
            };
          }).filter(c => c.id && c.id !== 'undefined');
          usedInnertube = true;
        } else if (type === 'playlist' && searchResults.playlists && searchResults.playlists.length > 0) {
          results.playlists = searchResults.playlists.slice(0, maxResults).map(p => {
            // Handle new youtubei.js v8+ LockupView structures
            // New structure: content_id, metadata.title.text, content_image.primary_thumbnail.image
            const playlistId = p.content_id || p.id || p.playlist_id || p.playlistId;

            // Title extraction - new structure uses metadata.title.text or metadata.title with runs
            let title = 'Playlist';
            if (p.metadata?.title?.text) {
              title = p.metadata.title.text;
            } else if (p.metadata?.title?.runs?.[0]?.text) {
              title = p.metadata.title.runs.map(r => r.text).join('');
            } else if (typeof p.title === 'string') {
              title = p.title;
            } else if (p.title?.text) {
              title = p.title.text;
            }

            // Author extraction from metadata
            let authorName = 'Unknown';
            if (p.metadata?.metadata_rows) {
              // Look for author in metadata rows
              for (const row of p.metadata.metadata_rows) {
                if (row.metadata_parts) {
                  for (const part of row.metadata_parts) {
                    if (part.text?.text) {
                      authorName = part.text.text;
                      break;
                    }
                  }
                }
                if (authorName !== 'Unknown') break;
              }
            }
            if (authorName === 'Unknown') {
              authorName = p.author?.name || p.channel?.name || 'Unknown';
            }

            // Thumbnail extraction - new structure uses content_image.primary_thumbnail.image
            let thumbnail = '';
            let thumbnailHigh = '';
            if (p.content_image?.primary_thumbnail?.image) {
              const images = p.content_image.primary_thumbnail.image;
              if (Array.isArray(images) && images.length > 0) {
                thumbnail = images[0]?.url || '';
                thumbnailHigh = images[images.length - 1]?.url || thumbnail;
              }
            } else if (p.thumbnails && Array.isArray(p.thumbnails)) {
              thumbnail = p.thumbnails[0]?.url || '';
              thumbnailHigh = p.thumbnails[p.thumbnails.length - 1]?.url || thumbnail;
            }

            // Video count extraction
            let videoCount = 0;
            if (p.content_image?.primary_thumbnail?.overlays) {
              for (const overlay of p.content_image.primary_thumbnail.overlays) {
                if (overlay.text?.text) {
                  const match = overlay.text.text.match(/\d+/);
                  if (match) videoCount = parseInt(match[0], 10);
                }
              }
            }
            if (!videoCount) {
              videoCount = p.video_count || p.videoCount || 0;
            }

            return {
              id: playlistId,
              title: title,
              artist: authorName,
              thumbnail: thumbnail,
              thumbnailHigh: thumbnailHigh,
              description: `${videoCount} videos`,
              itemCount: videoCount,
              isPlaylist: true
            };
          }).filter(p => p.id && p.id !== 'undefined');
          usedInnertube = true;
        } else if (searchResults.videos && searchResults.videos.length > 0) {
          results.videos = searchResults.videos
            .filter(v => !v.duration || v.duration.seconds >= 30 || v.is_live)
            .slice(0, maxResults)
            .map(v => ({
              id: v.id,
              title: v.title?.text || v.title,
              artist: v.author?.name || 'Unknown',
              thumbnail: v.thumbnails?.[0]?.url,
              thumbnailHigh: v.thumbnails?.[v.thumbnails.length - 1]?.url,
              description: v.description_snippet?.text || '',
              publishedAt: v.published?.text || '',
              duration: v.duration?.seconds || 0,
              isLive: v.is_live || false,
              viewCount: parseInt(v.view_count?.text?.replace(/[^0-9]/g, '') || '0'),
              likeCount: 0
            }))
            .filter(v => v.id && v.id !== 'undefined' && isValidMusicContent(v));
          usedInnertube = true;
        }

        if (usedInnertube) {
          logRouteInfo(`[✅ ${requestId}] Innertube returned ${results.videos.length + results.playlists.length + results.channels.length} results`);
          recordInnertubeSuccess();
        }
      } catch (err) {
        logRouteInfo(`[⚠️ ${requestId}] Innertube search failed, falling back to yt-search:`, err.message);
        recordInnertubeFailure();
      }
    }

    // 2. Fallback to yt-search if Innertube failed or returned nothing
    if (!usedInnertube || (results.videos.length === 0 && results.playlists.length === 0 && results.channels.length === 0)) {
      logRouteInfo(`[🔍 ${requestId}] Executing final yt-search fallback for "${lookupQuery}" (type: ${type})`);
      try {
        const r = await yts(type === 'playlist' ? { query, type: 'playlist' } : (type === 'channel' ? { query, type: 'channel' } : lookupQuery));

        if (type === 'channel') {
          results.channels = (r.channels || []).slice(0, maxResults).map(c => ({
            id: c.channelId || c.id,
            title: c.name || c.title,
            name: c.name || c.title,
            thumbnail: c.thumbnail || c.thumbnails?.[0]?.url || '',
            thumbnailHigh: c.thumbnail || c.thumbnails?.[0]?.url || '',
            subscriberCount: c.subCount || c.subscriberCount || '',
            isChannel: true
          })).filter(c => c.id && c.id !== 'undefined');
        } else if (type === 'playlist') {
          results.playlists = (r.playlists || []).slice(0, maxResults).map(p => ({
            id: p.listId,
            title: p.title,
            artist: p.author?.name || 'Unknown',
            thumbnail: p.thumbnail,
            thumbnailHigh: p.thumbnail,
            description: `Tracks: ${p.videoCount}`,
            itemCount: p.videoCount,
            isPlaylist: true
          })).filter(p => p.id && p.id !== 'undefined');
        } else {
          results.videos = (r.videos || []).slice(0, maxResults).map(v => ({
            id: v.videoId,
            title: v.title,
            artist: v.author?.name || 'Unknown',
            thumbnail: v.thumbnail,
            thumbnailHigh: v.thumbnail,
            description: v.description,
            publishedAt: v.ago,
            duration: v.seconds || 0,
            // Detect live streams: yt-search returns duration as "0" or has "LIVE" in title/description
            isLive: v.seconds === 0 || v.live === true || (v.duration?.text?.toLowerCase() === 'live'),
            viewCount: v.views,
            likeCount: 0
          })).filter(v => v.id && v.id !== 'undefined' && isValidMusicContent(v));
        }
      } catch (ytsError) {
        console.error(`[⚠️ ${requestId}] yt-search fallback also failed:`, ytsError.message);
        // Don't throw - just return empty results with a warning
        results._warning = 'Both search methods failed. Try again later.';
      }
    }

    cache.set(cacheKey, results, usedInnertube ? 90 : 300);
    logRouteInfo(`[✅ ${requestId}] Sending ${results.videos.length || results.playlists.length || results.channels.length} results to client`);
    recordSearchLatency(query, false, Date.now() - searchStart, usedInnertube, (results.videos?.length || 0) + (results.playlists?.length || 0) + (results.channels?.length || 0));
    endOperation('pendingSearches');
    res.json(results);

  } catch (error) {
    console.error(`[❌ ${requestId}] Search error:`, error.message);
    console.error(`[❌ ${requestId}] Stack:`, error.stack);
    console.error(`[❌ ${requestId}] Error details:`, {
      name: error.name,
      code: error.code,
      response: error.response?.status,
      responseData: error.response?.data,
    });
    if (!res.headersSent) {
      recordError('search_failure', error.message, '/api/youtube/search');
      endOperation('pendingSearches');
      res.status(500).json({
        error: 'Failed to fetch search results',
        ...devErrorDetails(error, {
          errorName: error.name,
          errorCode: error.code,
          apiStatus: error.response?.status,
          apiError: error.response?.data?.error?.message || error.response?.data
        })
      });
    }
  }
});

export const mapYtSearchVideoInfoToDetails = (info, fallbackId) => {
  const id = info?.videoId || info?.id || fallbackId;
  const thumbnail = info?.thumbnail || info?.image || '';
  const artist = typeof info?.author === 'string'
    ? info.author
    : info?.author?.name || 'Unknown';

  return {
    id,
    title: info?.title || 'Unknown Title',
    artist,
    thumbnail,
    thumbnailHigh: thumbnail,
    description: info?.description || '',
    duration: Number(info?.seconds) || 0,
    viewCount: Number(info?.views) || 0,
    likeCount: null,
  };
};

// Get video details
router.get('/video/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // SECURITY FIX: Validate video ID
    if (!validateVideoId(id)) {
      return res.status(400).json({
        error: 'Invalid video ID format',
        details: 'Video ID must be 11 characters (alphanumeric, dash, underscore)'
      });
    }

    if (apiKeys.length === 0) {
      const info = await yts({ videoId: id });
      return res.json(mapYtSearchVideoInfoToDetails(info, id));
    }

    const response = await executeWithFallback(async (apiKey) => {
      const client = createYoutubeiClient(apiKey);
      return client.post("/player", {
        ...youtubeiContext,
        videoId: id,
      });
    });

    const data = response.data;
    if (data?.playabilityStatus?.status !== "OK") {
      return res.status(403).json({
        error: "Video not playable",
        details: data?.playabilityStatus?.reason || "Unknown reason",
      });
    }

    const details = data.videoDetails;
    const thumbs = pickThumbnails(details?.thumbnail?.thumbnails || []);
    const videoData = {
      id: details.videoId,
      title: details.title,
      artist: details.author,
      thumbnail: thumbs.mid,
      thumbnailHigh: thumbs.high || thumbs.mid,
      description: details.shortDescription,
      duration: Number(details.lengthSeconds) || 0,
      viewCount: Number(details.viewCount) || 0,
      likeCount: null, // not reliably provided by Innertube
    };

    res.json(videoData);
  } catch (error) {
    console.error('YouTube API Error:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Failed to fetch video details',
      details: error.response?.data?.error?.message || error.message
    });
  }
});

// Get related videos
router.get('/related/:id', async (req, res) => {
  const requestId = Date.now().toString();
  logRouteInfo(`[🔍 ${requestId}] Related videos request for: ${req.params.id}`, req.query);

  try {
    const { id } = req.params;

    // SECURITY FIX: Validate video ID
    if (!validateVideoId(id)) {
      logRouteInfo(`[❌ ${requestId}] Invalid video ID format: ${id}`);
      return res.status(400).json({
        error: 'Invalid video ID format',
        details: 'Video ID must be 11 characters (alphanumeric, dash, underscore)'
      });
    }

    const maxResults = validateMaxResults(req.query.maxResults, 10, 50);
    logRouteInfo(`[🔍 ${requestId}] Fetching ${maxResults} related videos for: ${id}`);
    if (apiKeys.length === 0) {
      logRouteInfo(`[🔍 ${requestId}] No API key configured; using related-video fallback search`);
    }

    let videos = [];
    let usedFallback = false;

    // 1. Try Innertube API first
    try {
      if (apiKeys.length > 0) {
        videos = await executeWithFallback(async (apiKey) => {
          const client = createYoutubeiClient(apiKey, musicContext);
          const { data } = await client.post("/next", {
            ...musicContext,
            videoId: id,
            playlistId: `RD${id}`,
          });

          // Robust recursive search for videos in the response
          const rawVideos = findVideoRenderers(data);

          return rawVideos
            .map(mapVideoRenderer)
            .filter(Boolean)
            .filter((video) => video.id !== id && isLikelyMusicOrPodcast(video));
        });
      }
    } catch (err) {
      logRouteInfo(`[⚠️ ${requestId}] Innertube related fetch failed:`, err.message);
    }

    // 2. Fallback: If no videos found, use yt-search with a "related" query
    if (!videos || videos.length === 0) {
      logRouteInfo(`[🔍 ${requestId}] No related videos found via API. Attempting fallback search...`);
      usedFallback = true;

      // We need the video title/artist to perform a good search
      // Try to get it from cache or fetch basic details if not available
      let query = "music like video " + id; // worst case

      try {
        // Try to fetch video details to get a good search query
        const info = await yts({ videoId: id });
        if (info && info.title) {
          query = `songs similar to ${info.title} ${info.author?.name || ''}`;
          logRouteInfo(`[🔍 ${requestId}] Fallback query: "${query}"`);
        }
      } catch (e) {
        // If that fails, just search generically
        logRouteInfo(`[⚠️ ${requestId}] Could not get video details for fallback query:`, e.message);
      }

      try {
        const r = await yts(query);
        videos = (r.videos || [])
          .filter(v => v.videoId !== id) // Exclude current video
          .map(v => ({
            id: v.videoId,
            title: v.title,
            artist: v.author?.name || 'Unknown',
            thumbnail: v.thumbnail,
            thumbnailHigh: v.thumbnail,
            duration: v.seconds,
            viewCount: v.views,
            isLive: false // assume false for simple search results
          }))
          .filter(v => isLikelyMusicOrPodcast(v));
      } catch (e) {
        console.error(`[❌ ${requestId}] Fallback search failed:`, e.message);
      }
    }

    // Slice to requested limit
    videos = videos.slice(0, maxResults);

    logRouteInfo(`[✅ ${requestId}] Returning ${videos.length} related videos (${usedFallback ? 'via Fallback' : 'via Innertube'})`);
    res.json({ videos });
  } catch (error) {
    console.error(`[❌ ${requestId}] YouTube API Error:`, {
      message: error.message,
      status: error.response?.status,
      data: error.response?.data,
      code: error.code
    });

    // Handle specific error cases
    if (error.code === 'ECONNABORTED') {
      return res.status(504).json({
        error: 'Request timeout - YouTube API took too long to respond',
        code: 'TIMEOUT'
      });
    }

    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
      return res.status(503).json({
        error: 'Cannot reach YouTube API - Check your internet connection',
        code: 'NETWORK_ERROR'
      });
    }

    if (error.response?.status === 403) {
      const ytError = error.response.data?.error;
      // Check if this is a quota exceeded error
      const isQuotaExceeded = ytError?.message?.includes('quota') ||
        ytError?.errors?.some(e => e.reason === 'quotaExceeded');

      return res.status(403).json({
        error: 'YouTube API error',
        details: isQuotaExceeded
          ? 'API quota exceeded. Requests will be available again at midnight PT.'
          : 'API quota exceeded or invalid API key',
        reason: ytError?.errors?.[0]?.reason,
        code: 'YOUTUBE_API_ERROR'
      });
    }

    if (error.response?.status === 400) {
      return res.status(400).json({
        error: 'Invalid request to YouTube API',
        ...devErrorDetails(error, {
          details: error.response.data?.error?.message || error.message
        }),
        code: 'BAD_REQUEST'
      });
    }

    // Log the full error for debugging
    console.error(`[❌ ${requestId}] Full error object:`, JSON.stringify(error, null, 2));

    res.status(500).json({
      error: 'Failed to fetch related videos',
      code: 'INTERNAL_ERROR',
      ...(process.env.NODE_ENV === 'development' ? { debug: {
        message: error.message,
        stack: error.stack
      } } : {})
    });
  }
});

// Get audio stream URL for a video (using play-dl)
router.get('/audio/:videoId', async (req, res) => {
  const { videoId } = req.params;
  const requestId = Date.now().toString();

  logRouteInfo(`[🎵 ${requestId}] Audio stream request for: ${videoId}`);

  try {
    // SECURITY FIX: Validate video ID format
    if (!validateVideoId(videoId)) {
      return res.status(400).json({
        error: 'Invalid video ID format',
        details: 'Video ID must be 11 characters (alphanumeric, dash, underscore)'
      });
    }

    const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;

    // Check cache first
    const cacheKey = `audio:${videoId}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      logRouteInfo(`[💾 ${requestId}] Cache HIT for audio: ${videoId}`);
      return res.json(cached);
    }

    // Get video info using youtubei.js (replaces unstable play-dl)
    logRouteInfo(`[🌐 ${requestId}] Fetching audio info from YouTube (youtubei.js)...`);
    const yt = await getInnertubeForSearch();
    const info = await yt.getBasicInfo(videoId);

    if (!info || !info.streaming_data) {
      throw new Error('No streaming data returned from YouTube');
    }

    // Log video info for debugging
    logRouteInfo(`[🔍 ${requestId}] Video info received:`, {
      title: info.basic_info.title,
      duration: info.basic_info.duration,
      formats: info.streaming_data.adaptive_formats?.length || 0 + info.streaming_data.formats?.length || 0
    });

    const { quality = 'high' } = req.query;

    // Filter for valid audio formats
    const allFormats = [
      ...(info.streaming_data.adaptive_formats || []),
      ...(info.streaming_data.formats || [])
    ];

    let audioFormats = allFormats.filter(f => {
      // Look for audio-only formats or formats with audio
      const isAudioOnly = f.mime_type && f.mime_type.includes('audio');
      return isAudioOnly && (f.url || typeof f.decipher === 'function');
    });

    // Sort based on requested quality
    if (quality === 'low') {
      audioFormats.sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
    } else {
      audioFormats.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    }

    if (audioFormats.length === 0) {
      return res.status(404).json({
        error: 'No valid audio stream available for this video',
        details: 'YouTube returned no compatible audio formats.',
        videoTitle: info.basic_info.title,
        videoId: videoId
      });
    }

    // Pick format
    const bestAudio = audioFormats[0];

    // Decipher URL if needed (decipher() returns a promise in youtubei.js)
    let finalUrl = bestAudio.url;
    if (!finalUrl && typeof bestAudio.decipher === 'function') {
      finalUrl = await bestAudio.decipher();
    }
    const audioUrl = normalizeAudioStreamUrl(finalUrl);

    if (!audioUrl) {
      return res.status(502).json({
        error: 'Failed to resolve a playable audio stream URL',
        details: 'YouTube returned audio metadata without a valid stream URL.',
        videoTitle: info.basic_info.title,
        videoId: videoId
      });
    }

    const result = {
      videoId,
      audioUrl,
      bitrate: bestAudio.bitrate,
      quality: bestAudio.quality_label || 'unknown',
      codec: bestAudio.mime_type || 'unknown',
      container: bestAudio.mime_type?.split(';')[0] || 'unknown',
      contentLength: bestAudio.content_length,
      title: info.basic_info.title,
      duration: info.basic_info.duration,
    };

    // Dynamic Cache TTL Calculation
    let ttl = 3600; // Default to 1 hour (was 30s)

    try {
      // Extract 'expire' parameter from URL (Unix timestamp)
      if (audioUrl) {
        const urlObj = new URL(audioUrl);
        const expireParam = urlObj.searchParams.get('expire');

        if (expireParam) {
          const expireTime = parseInt(expireParam, 10);
          const now = Math.floor(Date.now() / 1000);
          const remaining = expireTime - now;

          // Cache for remaining time minus 5 minutes buffer
          // But not more than 6 hours (standard max) and not less than 1 minute
          if (remaining > 300) {
            ttl = Math.min(remaining - 300, 21600);
            logRouteInfo(`[⏱️ ${requestId}] Dynamic TTL calculated: ${Math.floor(ttl / 60)}m (expires in ${Math.floor(remaining / 60)}m)`);
          }
        }
      }
    } catch (e) {
      console.warn(`[⚠️ ${requestId}] Failed to calculate dynamic TTL:`, e.message);
    }

    cache.set(cacheKey, result, ttl);

    logRouteInfo(`[✅ ${requestId}] Audio stream ready: ${bestAudio.bitrate}kbps (Cached for ${Math.floor(ttl / 60)}m)`);
    res.json(result);

  } catch (error) {
    console.error(`[❌ ${requestId}] Audio stream error:`, {
      message: error.message,
      videoId,
      stack: error.stack
    });

    // Handle rate limiting from YouTube/play-dl
    if (error.message.includes('429') || error.message.includes('too many requests') || error.message.includes('quota')) {
      return res.status(429).json({
        error: 'Too many requests',
        details: 'YouTube is rate limiting requests. Please wait a moment before trying again.'
      });
    }

    if (error.message.includes('Video unavailable')) {
      return res.status(404).json({
        error: 'Video not available',
        details: 'This video may be private, deleted, or region-restricted'
      });
    }

    if (error.message.includes('copyright')) {
      return res.status(451).json({
        error: 'Video unavailable due to copyright',
        details: 'This video cannot be streamed due to copyright restrictions'
      });
    }

    // Handle play-dl specific errors
    if (error.message.includes('private') || error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Video not available',
        details: 'This video may be private, deleted, or region-restricted'
      });
    }

    res.status(500).json({
      error: 'Failed to get audio stream',
      ...devErrorDetails(error)
    });
  }
});


// Get playlist details and videos
router.get('/playlist/:id', async (req, res) => {
  const { id } = req.params;
  const requestId = Date.now().toString();
  logRouteInfo(`[🔍 ${requestId}] Playlist request for: ${id}`);

  try {
    if (!isValidPlaylistId(id)) {
      return res.status(400).json({ error: 'Invalid playlist ID format' });
    }

    const cacheKey = `playlist:${id}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      logRouteInfo(`[💾 ${requestId}] Cache HIT for playlist: ${id}`);
      return res.json(cached);
    }

    let results = null;

    // 1. Try Innertube if API keys are available
    if (apiKeys.length > 0) {
      try {
        logRouteInfo(`[🌐 ${requestId}] Fetching playlist from Innertube: ${id}`);
        const response = await executeWithFallback(async (apiKey) => {
          const client = createYoutubeiClient(apiKey);

          // Fix for Mix IDs (RD...) and standard Playlist IDs
          // Mix IDs should not have VL prepended. Standard PL IDs usually do.
          const isMix = id.startsWith('RD');
          const browseId = isMix ? id : (id.startsWith('VL') ? id : `VL${id}`);

          logRouteInfo(`[🌐 ${requestId}] Using browseId: ${browseId}`);

          return client.post("/browse", {
            ...youtubeiContext,
            browseId: browseId,
          });
        });

        const data = response.data;

        // Robust Playlist Title Extraction Strategy
        let title = null;

        // 1. Sidebar Primary Info (Most common for playlist view)
        const sidebar = data.sidebar?.playlistSidebarRenderer?.items?.[0]?.playlistSidebarPrimaryInfoRenderer;
        if (sidebar?.title?.runs?.[0]?.text) title = sidebar.title.runs[0].text;
        else if (sidebar?.title?.simpleText) title = sidebar.title.simpleText;

        // 2. Header (Newer layout)
        if (!title) {
          const header = data.header?.playlistHeaderRenderer || data.header?.musicHeaderRenderer;
          if (header?.title?.simpleText) title = header.title.simpleText;
          else if (header?.title?.runs?.[0]?.text) title = header.title.runs[0].text;
        }

        // 3. Microformat (Metadata - usually reliable)
        if (!title) {
          const microformat = data.microformat?.microformatDataRenderer;
          if (microformat?.title) title = microformat.title;
        }

        // 4. Content (Old specific path)
        if (!title) {
          title = data.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents?.[0]?.playlistVideoListRenderer?.title?.runs?.[0]?.text;
        }

        // 5. Fallback only if absolutely everything fails
        if (!title) title = "Unknown Playlist";

        // Use the global findVideoRenderers for robust extraction
        const renderers = findVideoRenderers(data);
        const videos = renderers
          .map(mapVideoRenderer)
          .filter(Boolean);

        if (videos.length > 0) {
          results = { title, videos };
        }

      } catch (err) {
        logRouteInfo(`[⚠️ ${requestId}] Innertube playlist fetch failed:`, err.message);
      }
    }

    // 2. Fallback to yt-search
    if (!results) {
      logRouteInfo(`[🔍 ${requestId}] Executing playlist yt-search fallback for: ${id}`);
      const r = await yts({ listId: id });

      const videos = (r.videos || []).map(v => ({
        id: v.videoId,
        title: v.title,
        artist: v.author?.name || 'Unknown',
        thumbnail: v.thumbnail,
        thumbnailHigh: v.thumbnail,
        duration: v.seconds,
        viewCount: 0,
        isPlaylist: false
      }));

      if (r.title) {
        results = { title: r.title, videos };
      }
    }

    if (results) {
      cache.set(cacheKey, results, 3600);
      return res.json(results);
    }

    res.status(404).json({ error: 'Playlist not found' });

  } catch (error) {
    console.error(`[❌ ${requestId}] Playlist error:`, error.message);
    return res.status(500).json({ error: 'Failed to fetch playlist' });
  }
});

// Get lyrics for a track - uses LRCLIB aggregator with YouTube Music fallback
router.get('/lyrics', async (req, res) => {
  const requestId = Date.now().toString();
  const { track_name, artist_name, album_name, duration, video_id, raw_title, raw_artist } = req.query;

  logRouteInfo(`[🎤 ${requestId}] Lyrics request:`, { track_name, artist_name, duration });

  try {
    // Validate required params
    if (!track_name) {
      return res.status(400).json({
        error: 'Missing required parameters',
        details: 'track_name is required'
      });
    }

    const trackDuration = parseInt(duration, 10) || 0;
    const lyricsCacheKey = createLyricsCacheKey({
      videoId: video_id,
      trackName: track_name,
      artistName: artist_name,
      rawTitle: raw_title,
      rawArtist: raw_artist,
      duration: trackDuration,
    });
    const result = await lyricsCoordinator.resolve(lyricsCacheKey, async () => {
      const resolveStartedAt = Date.now();
      const lrclibTelemetry = { requests: [] };

      const toLRCLIBResponse = (match) => ({
        lyrics: match.plainLyrics || '',
        syncedLyrics: match.syncedLyrics || null,
        instrumental: match.instrumental || false,
        source: match.source,
        trackName: match.trackName,
        artistName: match.artistName,
        albumName: match.albumName,
        matchConfidence: match.matchConfidence,
        syncedLyricsTrusted: match.syncedLyricsTrusted || false,
        resolverVersion: LYRICS_RESOLVER_VERSION,
      });

      const createResult = (status, body, cacheTtlSeconds) => ({
        status,
        body,
        cacheTtlSeconds,
      });

      const lrclibPromise = getLyricsAggregated({
        trackName: track_name,
        artistName: artist_name || raw_artist || '',
        albumName: album_name || '',
        duration: trackDuration,
        videoTitle: raw_title || track_name,
        videoArtist: raw_artist || artist_name || '',
      }, { telemetry: lrclibTelemetry }).catch(err => {
        logRouteInfo(`[⚠️ ${requestId}] LRCLIB resolver failed:`, err.message);
        return null;
      });

      const extractYoutubeMusicLyrics = (data) => {
        if (!data) return null;

        const findPanels = (obj) => {
          if (!obj || typeof obj !== 'object') return null;
          if (obj.engagementPanels) return obj.engagementPanels;
          for (const key in obj) {
            const found = findPanels(obj[key]);
            if (found) return found;
          }
          return null;
        };

        const engagementPanels = findPanels(data) || [];
        const lyricsPanel = engagementPanels.find(p => {
          const id = p.engagementPanelSectionListRenderer?.panelIdentifier;
          return id === 'engagement-panel-lyrics' || id === 'engagement-panel-music-lyrics';
        });

        if (!lyricsPanel) return null;

        const renderer = lyricsPanel.engagementPanelSectionListRenderer.content?.sectionListRenderer?.contents?.[0]?.musicLyricsRenderer;
        const lyricsText = renderer?.description?.runs?.map(r => r.text).join('') || '';
        const footer = renderer?.footer?.runs?.map(r => r.text).join('') || '';

        if (!lyricsText) return null;

        return {
          lyrics: lyricsText,
          syncedLyrics: null,
          instrumental: false,
          source: 'YouTube Music',
          footer,
          trackName: track_name,
          artistName: artist_name || raw_artist || '',
          resolverVersion: LYRICS_RESOLVER_VERSION,
        };
      };

      const ytmPromise = (video_id && validateVideoId(video_id) && apiKeys.length > 0)
        ? executeWithFallback(async (apiKey) => {
          const client = createYoutubeiClient(apiKey, musicContext);
          return client.post("/next", { ...musicContext, videoId: video_id });
        }).catch(err => {
          logRouteInfo(`[⚠️ ${requestId}] YTM fetch failed:`, err.message);
          return null;
        })
        : Promise.resolve(null);

      const lrclibResult = await lrclibPromise;

      if (lrclibResult?.syncedLyrics) {
        const providerSummary = summarizeLyricsTelemetry(lrclibTelemetry);
        logRouteInfo(`[✅ ${requestId}] LRCLIB synced lyrics winner: "${lrclibResult.trackName}" (${Date.now() - resolveStartedAt}ms, ${providerSummary.totalRequests} LRCLIB requests)`);
        return createResult(200, toLRCLIBResponse(lrclibResult), LYRICS_SUCCESS_TTL_SECONDS);
      }

      const ytmResponse = await ytmPromise;
      const ytmLyrics = extractYoutubeMusicLyrics(ytmResponse?.data);
      if (ytmLyrics) {
        logRouteInfo(`[✅ ${requestId}] YouTube Music lyrics winner: ${video_id} (${Date.now() - resolveStartedAt}ms)`);
        return createResult(200, ytmLyrics, LYRICS_SUCCESS_TTL_SECONDS);
      }

      if (lrclibResult) {
        const providerSummary = summarizeLyricsTelemetry(lrclibTelemetry);
        logRouteInfo(`[✅ ${requestId}] LRCLIB plain lyrics winner: "${lrclibResult.trackName}" (${Date.now() - resolveStartedAt}ms, ${providerSummary.totalRequests} LRCLIB requests)`);
        return createResult(200, toLRCLIBResponse(lrclibResult), LYRICS_SUCCESS_TTL_SECONDS);
      }

      const providerSummary = summarizeLyricsTelemetry(lrclibTelemetry);
      if (providerSummary.rateLimited || (providerSummary.failureCount > 0 && providerSummary.successCount === 0)) {
        logRouteInfo(`[⚠️ ${requestId}] Lyrics provider unavailable (${Date.now() - resolveStartedAt}ms):`, providerSummary);
        return createResult(503, {
          error: 'Lyrics provider temporarily unavailable',
          retryable: true,
          resolverVersion: LYRICS_RESOLVER_VERSION,
        }, LYRICS_PROVIDER_ERROR_TTL_SECONDS);
      }

      logRouteInfo(`[❌ ${requestId}] No lyrics found via any method (${Date.now() - resolveStartedAt}ms, ${providerSummary.totalRequests} LRCLIB requests).`);
      return createResult(404, {
        error: 'Lyrics not available for this track',
        resolverVersion: LYRICS_RESOLVER_VERSION,
      }, LYRICS_NOT_FOUND_TTL_SECONDS);
    });

    if (result.cacheHit) {
      logRouteInfo(`[⚡ ${requestId}] Lyrics cache hit: ${lyricsCacheKey}`);
    } else if (result.deduped) {
      logRouteInfo(`[🔁 ${requestId}] Lyrics in-flight dedupe hit: ${lyricsCacheKey}`);
    }

    return res.status(result.status).json({
      ...result.body,
      cacheHit: result.cacheHit,
      deduped: result.deduped,
    });

  } catch (error) {
    console.error(`[❌ ${requestId}] Lyrics error:`, error.message);
    res.status(500).json({
      error: 'Failed to fetch lyrics',
      ...devErrorDetails(error)
    });
  }
});

// Legacy endpoint for backwards compatibility
router.get('/lyrics/:videoId', async (req, res) => {
  const { videoId } = req.params;
  const requestId = Date.now().toString();

  logRouteInfo(`[🎤 ${requestId}] Legacy lyrics request for: ${videoId}`);

  try {
    if (apiKeys.length === 0) {
      return res.status(500).json({ error: 'YouTube API key not configured' });
    }

    if (!validateVideoId(videoId)) {
      return res.status(400).json({ error: 'Invalid video ID format' });
    }

    const response = await executeWithFallback(async (apiKey) => {
      const client = createYoutubeiClient(apiKey, musicContext);
      return client.post("/next", {
        ...musicContext,
        videoId: videoId,
      });
    });

    const data = response.data;

    // Recursive search for engagement panels
    const findPanels = (obj) => {
      if (!obj || typeof obj !== 'object') return null;
      if (obj.engagementPanels) return obj.engagementPanels;
      for (const key in obj) {
        const found = findPanels(obj[key]);
        if (found) return found;
      }
      return null;
    };

    const engagementPanels = findPanels(data) || [];

    // Find lyrics panel
    const lyricsPanel = engagementPanels.find(p => {
      const id = p.engagementPanelSectionListRenderer?.panelIdentifier;
      return id === 'engagement-panel-lyrics' || id === 'engagement-panel-music-lyrics';
    });

    if (!lyricsPanel) {
      const availablePanels = engagementPanels.map(p => p.engagementPanelSectionListRenderer?.panelIdentifier).filter(Boolean);
      logRouteInfo(`[🎤 ${requestId}] No lyrics panel found for: ${videoId}.`);
      logRouteInfo(`[🎤 ${requestId}] Available Panels: [${availablePanels.join(', ')}]`);
      if (availablePanels.length === 0) {
        logRouteInfo(`[🎤 ${requestId}] Response top-level keys:`, Object.keys(data));
      }
      return res.status(404).json({ error: 'Lyrics not available for this track' });
    }

    const renderer = lyricsPanel.engagementPanelSectionListRenderer.content?.sectionListRenderer?.contents?.[0]?.musicLyricsRenderer;

    if (!renderer) {
      return res.status(404).json({ error: 'Lyrics content not found' });
    }

    const lyricsText = renderer.description?.runs?.map(r => r.text).join('') || '';
    const footer = renderer.footer?.runs?.map(r => r.text).join('') || '';

    if (!lyricsText) {
      return res.status(404).json({ error: 'Empty lyrics content' });
    }

    logRouteInfo(`[✅ ${requestId}] Lyrics found for: ${videoId} (${lyricsText.length} chars)`);
    res.json({
      videoId,
      lyrics: lyricsText,
      footer: footer,
      source: 'YouTube Music'
    });

  } catch (error) {
    console.error(`[❌ ${requestId}] Lyrics error:`, error.message);
    res.status(500).json({
      error: 'Failed to fetch lyrics',
      ...devErrorDetails(error)
    });
  }
});

// ============================================
// SEARCH SUGGESTIONS - Lightweight autocomplete
// ============================================

// Separate cache for suggestions (5 minute TTL for faster responses)
const suggestCache = new NodeCache({
  stdTTL: 300, // 5 minutes
  checkperiod: 60,
  useClones: false
});

/**
 * GET /suggest - Lightweight search suggestions
 * Returns top 8 suggestions quickly for autocomplete
 * Query params:
 *   - q: search query (min 2 chars)
 */
router.get('/suggest', async (req, res) => {
  const requestId = Date.now().toString().slice(-6);
  const startTime = Date.now();

  try {
    const query = (req.query.q || '').trim();

    // Validate minimum query length
    if (query.length < 2) {
      return res.json({ suggestions: [], timing: { total: 0 } });
    }

    const lookupQuery = normalizeMusicSearchQuery(query);

    // Check cache first
    const cacheKey = `suggest:${query.toLowerCase()}`;
    const cached = suggestCache.get(cacheKey);
    if (cached) {
      return res.json({
        ...cached,
        cached: true,
        timing: { total: Date.now() - startTime }
      });
    }

    logRouteInfo(`[💡 ${requestId}] Fetching suggestions for: "${query}"${lookupQuery !== query ? ` using "${lookupQuery}"` : ''}`);

    // Use Innertube for high-quality suggestions
    const suggestions = [];

    try {
      const yt = await getInnertubeForSearch();
      const results = await yt.getSuggestions(lookupQuery);

      // Map Innertube suggestions
      // Note: getSuggestions returns a list of strings or objects depending on version
      const rawSuggestions = results.suggestions || [];

      for (const s of rawSuggestions) {
        const text = typeof s === 'string' ? s : (s.text || s.query);
        if (!text) continue;

        suggestions.push({
          text: text,
          type: 'api'
        });

        if (suggestions.length >= 8) break;
      }
    } catch (ytError) {
      logRouteInfo(`[⚠️ ${requestId}] Innertube suggestions failed, fallback to yt-search:`, ytError.message);

      // Fallback to yt-search if Innertube fails
      try {
        const searchResult = await yts({ query: lookupQuery, pages: 1 });
        const videos = (searchResult.videos || [])
          .map(v => ({
            id: v.videoId,
            title: v.title,
            artist: v.author?.name || 'Unknown',
            thumbnail: v.thumbnail,
            duration: v.seconds || 0,
            isLive: v.seconds === 0 || v.live === true || v.duration?.text?.toLowerCase() === 'live',
            url: v.url,
          }))
          .filter(v => v.id && v.id !== 'undefined' && isValidMusicContent(v))
          .slice(0, 8);

        for (const v of videos) {
          suggestions.push({
            id: v.id,
            text: v.title,
            artist: v.artist,
            type: 'api'
          });
          if (suggestions.length >= 8) break;
        }
      } catch (e) {
        console.error(`[❌ ${requestId}] Everything failed:`, e.message);
      }
    }

    const result = {
      suggestions,
      query,
      timing: {
        total: Date.now() - startTime
      }
    };

    suggestCache.set(cacheKey, result);
    res.json(result);

  } catch (error) {
    console.error(`[❌ ${requestId}] Suggestion error:`, error.message);
    res.json({
      suggestions: [],
      error: isDevelopment() ? error.message : 'Suggestions unavailable',
      timing: { total: Date.now() - startTime }
    });
  }
});

/**
 * GET /suggest/debug - Diagnostic endpoint for suggestion ranking
 * Shows internal timing and source breakdown
 */
router.get('/suggest/debug', async (req, res) => {
  const query = (req.query.q || '').trim();

  if (query.length < 2) {
    return res.json({
      error: 'Query must be at least 2 characters',
      query
    });
  }

  const cacheKey = `suggest:${query.toLowerCase()}`;
  const cached = suggestCache.get(cacheKey);

  res.json({
    query,
    cacheStatus: cached ? 'HIT' : 'MISS',
    cacheSize: suggestCache.keys().length,
    cacheTTL: 300,
    cached: cached || null,
    note: 'Call /suggest?q=... first to populate cache, then check /suggest/debug?q=...'
  });
});

export const summarizeResolveBatchResults = (results = []) => {
  const resolved = results.filter(result => result?.url).length;
  const cacheHits = results.filter(result => result?.url && result.cached).length;
  const failures = results.length - resolved;

  return { resolved, cacheHits, failures };
};

export const normalizeAudioStreamUrl = (value) => {
  const resolved = value?.toString?.() ?? value;
  const trimmed = typeof resolved === 'string' ? resolved.trim() : '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
};

export const createSerialTaskQueue = () => {
  let tail = Promise.resolve();

  return (task) => {
    if (typeof task !== 'function') {
      return Promise.reject(new Error('Queued task must be a function'));
    }

    const run = tail.then(() => task(), () => task());
    tail = run.catch(() => {});
    return run;
  };
};

const enqueueResolveBatch = createSerialTaskQueue();

const createResolveBatchAbortError = () => {
  const error = new Error('Resolve batch aborted');
  error.name = 'AbortError';
  return error;
};

const isResolveBatchAbortError = (error) => (
  error?.name === 'AbortError' ||
  error?.code === 'ABORT_ERR' ||
  /aborted/i.test(error?.message || '')
);

const throwIfResolveBatchAborted = (signal) => {
  if (signal?.aborted) {
    throw createResolveBatchAbortError();
  }
};

export const resolveBatchStreamUrls = async (
  requestedIds = [],
  quality = 'high',
  { resolveStreamUrlImpl = resolveStreamUrl, mapError = devErrorDetails, signal } = {}
) => {
  const results = [];
  let cachedCount = 0;

  for (const id of requestedIds) {
    throwIfResolveBatchAborted(signal);

    try {
      const result = await resolveStreamUrlImpl(id, quality, { priority: 'low', signal });
      if (result.cached) cachedCount++;
      results.push(result);
    } catch (e) {
      if (signal?.aborted || isResolveBatchAbortError(e)) {
        throw e;
      }

      results.push({
        success: false,
        error: 'Failed to resolve stream URL',
        ...mapError(e)
      });
    }
  }

  return { results, cachedCount };
};

/**
 * POST /resolve-batch - Prefetch stream URLs to warm cache
 * Body: { videoIds: string[], quality?: 'low' | 'medium' | 'high' }
 */
router.post('/resolve-batch', async (req, res) => {
  const { videoIds } = req.body;
  let quality;
  try {
    quality = validateQuality(req.body?.quality, { strict: true });
  } catch (error) {
    return res.status(400).json({ error: 'Invalid quality', details: error.message });
  }

  if (!videoIds || !Array.isArray(videoIds)) {
    return res.status(400).json({ error: 'videoIds must be an array' });
  }

  const requestedIds = videoIds.slice(0, 5);
  const invalidIds = requestedIds.filter(id => !validateVideoId(id));
  if (invalidIds.length > 0) {
    return res.status(400).json({
      error: 'Invalid videoId format',
      invalidVideoIds: invalidIds
    });
  }

  const startTime = Date.now();
  let cachedCount = 0;
  const abortController = new AbortController();
  let responseStarted = false;
  const abortBatch = () => {
    if (!responseStarted && !abortController.signal.aborted) {
      abortController.abort();
    }
  };

  req.once('aborted', abortBatch);
  res.once('close', abortBatch);

  try {
    // Warm through one global lane so concurrent background batches cannot occupy every resolver slot.
    const { results, cachedCount: resolvedCachedCount } = await enqueueResolveBatch(() =>
      resolveBatchStreamUrls(requestedIds, quality, { signal: abortController.signal })
    );
    cachedCount = resolvedCachedCount;
    const summary = summarizeResolveBatchResults(results);

    if (abortController.signal.aborted || res.destroyed || res.writableEnded) {
      return;
    }

    responseStarted = true;
    res.json({
      success: true,
      cached: cachedCount,
      cacheHits: summary.cacheHits,
      resolved: summary.resolved,
      failures: summary.failures,
      quality,
      total: results.length,
      elapsed: Date.now() - startTime
    });
  } catch (error) {
    if (abortController.signal.aborted || isResolveBatchAbortError(error)) {
      logger.info('Batch stream URL resolve aborted after client disconnect', {
        total: requestedIds.length,
        quality,
        elapsed: Date.now() - startTime
      });
      return;
    }

    responseStarted = true;
    res.status(500).json({
      error: 'Failed to resolve stream URLs',
      ...devErrorDetails(error)
    });
  } finally {
    req.off('aborted', abortBatch);
    res.off('close', abortBatch);
  }
});

const hasShortTrackMusicEvidence = (combined) => {
  const shortTrackIndicators = [
    'official audio',
    'official video',
    'music video',
    'lyric video',
    'remastered',
    'interlude',
    'intro',
    'outro',
    'audio',
    'song',
    'track',
    'take ',
    'takes ',
    'feat.',
    'ft.'
  ];

  return shortTrackIndicators.some(indicator => combined.includes(indicator));
};

// Helper to identify strictly music content (Songs only, no shorts/podcasts/mixes/junk)
export const isValidMusicContent = (video) => {
  if (!video) return false;

  const title = (video.title || '').toLowerCase();
  const artist = (video.artist || video.channelTitle || '').toLowerCase();
  const description = (video.description || '').toLowerCase();
  const combined = `${title} ${artist} ${description}`;
  const duration = video.duration || 0;

  // 1. HARD EXCLUSIONS (Keywords)
  const blacklist = [
    '#shorts', 'shorts', // Shorts
    'reaction', 'review', 'analysis', // Commentary
    'gameplay', 'walkthrough', 'tutorial', 'how to', // Gaming/Edu
    'meme', 'funny', 'try not to', 'challenge', // Entertainment
    'podcast', 'episode', 'interview', // Talk
    'full album', 'jukebox', // Collections (keep separate)
    // 'mix' and 'compilation' are tricky, sometimes people want mixes.
    // But user said "just songs", so we exclude long mixes.
    ' 1 hour', ' 10 hours', // Long loop indicators
    'news', 'breaking', 'politics', 'government', 'dearness allowance',
    'da hike', 'pay commission', 'salary', 'employee', 'employees',
    'pension', 'budget', 'court', 'case update', 'west bengal',
    'nba', 'nfl', 'cricket', 'basketball', 'game highlights',
    'travel', 'youtuber'
  ];

  if (blacklist.some(word => combined.includes(word))) return false;

  // 2. DURATION CHECKS

  // Too Long: > 12 minutes (720s) -> Likely a mix, podcast, or compilation.
  // Most songs are 2-5 mins. "Bohemian Rhapsody" is ~6 mins. "All Too Well" is ~10.
  if (duration > 720) return false;

  // Too Short: < 60s is often Shorts content, but legitimate short songs exist.
  // Keep blocking very tiny clips and require explicit music metadata for 20-59s tracks.
  if (duration > 0 && duration < 20) return false;
  if (duration >= 20 && duration < 60 && !hasShortTrackMusicEvidence(combined)) return false;

  // 3. ZERO DURATION HANDLING (Recent uploads / Live)
  // If duration is 0 (missing), we must be VERY strict about the Title to ensure it's music.
  if (duration === 0) {
    const musicIndicators = [
      'official video', 'official audio', 'lyric video',
      'visualizer', 'music video', ' new song', 'full song',
      'feat.', 'ft.', 'prod.', 'audio'
    ];
    if (!musicIndicators.some(indicator => title.includes(indicator))) {
      return false; // Reject ambiguous 0-duration items
    }
  }

  // 4. METADATA CHECKS (if available)
  if (video.isLive) return false; // Exclude live streams for "Songs" section

  return true;
};

// Helper to sanitize tracks for frontend
const sanitizeTracks = (tracks) => {
  return tracks.map(t => {
    // Ensure ID is present
    const id = t.id || t.videoId;
    if (!id) return null;

    return {
      id: id,
      title: t.title || 'Unknown Title',
      artist: t.artist || 'Unknown Artist',
      thumbnail: t.thumbnail || t.thumbnailHigh || null,
      duration: t.duration || 0,
      views: t.viewCount || 0,
      isLive: !!t.isLive,
      album: t.album || null
    };
  }).filter(Boolean);
};

// --- Artist Biometrics Endpoint ---
router.get('/artist', async (req, res) => {
  const artistName = req.query.name || req.query.q;
  if (!artistName) {
    return res.status(400).json({ error: "Artist name is required" });
  }

  try {
    const startTime = Date.now();
    // Search for the artist across YouTube
    const searchResult = await yts({ search: artistName });

    // Find the closest matching channel
    const channels = searchResult.channels || [];
    let bestChannel = channels.find(c => c.name.toLowerCase() === artistName.toLowerCase()) || channels[0];

    // Gather top tracks from video results
    const topTracks = searchResult.videos.filter(v =>
      v.author.name.toLowerCase().includes(artistName.toLowerCase()) ||
      v.title.toLowerCase().includes(artistName.toLowerCase())
    ).slice(0, 5).map(v => ({
      id: v.videoId,
      title: v.title,
      artist: v.author.name,
      thumbnail: v.thumbnail,
      views: v.views,
      duration: v.seconds
    }));

    const rawVideoCount = Number(bestChannel?.videoCount);
    const videoCount = Number.isFinite(rawVideoCount) && rawVideoCount >= 0 ? rawVideoCount : null;

    res.json({
      success: true,
      data: {
        name: bestChannel ? bestChannel.name : artistName,
        thumbnail: bestChannel ? bestChannel.thumbnail : null,
        subscribers: bestChannel ? bestChannel.subCountLabel : null,
        videoCount,
        topTracks
      },
      elapsed: Date.now() - startTime
    });
  } catch (error) {
    console.error(`[Error] /artist endpoint failed:`, error);
    res.status(500).json({ error: "Failed to fetch artist info" });
  }
});

export default router;
