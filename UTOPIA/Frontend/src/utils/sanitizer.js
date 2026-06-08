/**
 * Sanitization utilities to prevent XSS attacks
 * Uses DOMPurify to sanitize user-generated content
 */
import DOMPurify from 'dompurify';
import { normalizeTrackMediaItem, normalizeTrackMediaItems } from './mediaItem.js';

const HTTPS_UPGRADE_HOSTS = [
  'googleusercontent.com',
  'ggpht.com',
  'ytimg.com',
  'youtube.com',
];

const shouldUpgradeToHttps = (hostname) => {
  const normalizedHostname = String(hostname || '').toLowerCase();
  return HTTPS_UPGRADE_HOSTS.some((host) => (
    normalizedHostname === host || normalizedHostname.endsWith(`.${host}`)
  ));
};

let domPurifyInstance = null;

const getDomPurify = () => {
  if (typeof DOMPurify?.sanitize === 'function') {
    return DOMPurify;
  }

  if (domPurifyInstance) {
    return domPurifyInstance;
  }

  if (typeof DOMPurify === 'function' && typeof window !== 'undefined') {
    domPurifyInstance = DOMPurify(window);
    return domPurifyInstance;
  }

  return null;
};

const stripHtmlTags = (value) => value.replace(/<[^>]*>/g, '');

const hasOwn = (item, key) => Object.prototype.hasOwnProperty.call(item, key);

const assignNormalizedUrl = (target, source, key) => {
  if (hasOwn(source, key)) {
    target[key] = normalizeMediaUrl(source[key]);
  }
};

const assignNormalizedThumbnailObject = (target, source, key) => {
  if (hasOwn(source, key)) {
    target[key] = normalizeThumbnailObject(source[key]);
  }
};

const assignNormalizedThumbnailList = (target, source, key) => {
  if (hasOwn(source, key)) {
    target[key] = normalizeThumbnailList(source[key]);
  }
};

/**
 * Sanitizes HTML content, removing all potentially dangerous elements
 * @param {string} dirty - Potentially unsafe HTML string
 * @returns {string} Sanitized string with no HTML tags
 */
export function sanitizeHTML(dirty) {
  if (!dirty || typeof dirty !== 'string') {
    return '';
  }

  const purifier = getDomPurify();
  if (!purifier?.sanitize) {
    return stripHtmlTags(dirty);
  }
  
  // Remove all HTML tags - we don't allow any HTML in user content
  return purifier.sanitize(dirty, {
    ALLOWED_TAGS: [], // No HTML tags allowed
    ALLOWED_ATTR: [], // No attributes allowed
    KEEP_CONTENT: true // Keep text content
  });
}

export function normalizeMediaUrl(value) {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol === 'http:' && shouldUpgradeToHttps(url.hostname)) {
      url.protocol = 'https:';
      return url.toString();
    }
  } catch (error) {
    return trimmed;
  }

  return trimmed;
}

const normalizeThumbnailObject = (thumbnail) => {
  if (!thumbnail || typeof thumbnail !== 'object') {
    return thumbnail;
  }

  return {
    ...thumbnail,
    url: normalizeMediaUrl(thumbnail.url),
  };
};

const normalizeThumbnailList = (thumbnails) => (
  Array.isArray(thumbnails)
    ? thumbnails.map(normalizeThumbnailObject)
    : thumbnails
);

export function sanitizeMediaItem(item) {
  if (!item || typeof item !== 'object') {
    return item;
  }

  const normalized = { ...item };

  assignNormalizedUrl(normalized, item, 'thumbnail');
  assignNormalizedUrl(normalized, item, 'thumbnailHigh');
  assignNormalizedUrl(normalized, item, 'image');
  assignNormalizedThumbnailObject(normalized, item, 'best_thumbnail');
  assignNormalizedThumbnailList(normalized, item, 'thumbnails');

  if (item.author && typeof item.author === 'object') {
    const author = { ...item.author };
    assignNormalizedUrl(author, item.author, 'thumbnail');
    assignNormalizedUrl(author, item.author, 'thumbnailHigh');
    assignNormalizedThumbnailObject(author, item.author, 'bestAvatar');
    assignNormalizedThumbnailList(author, item.author, 'avatars');
    assignNormalizedThumbnailList(author, item.author, 'thumbnails');
    normalized.author = author;
  }

  return normalized;
}

export function sanitizeMediaItems(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.map(sanitizeMediaItem);
}

/**
 * Sanitizes a track object, cleaning all user-generated fields
 * @param {Object} track - Track object to sanitize
 * @returns {Object} Sanitized track object
 */
export function sanitizeTrack(track) {
  if (!track || typeof track !== 'object') {
    return track;
  }

  const normalizedTrack = sanitizeMediaItem(track);
  
  return normalizeTrackMediaItem({
    ...normalizedTrack,
    title: sanitizeHTML(normalizedTrack.title),
    artist: sanitizeHTML(normalizedTrack.artist),
    description: normalizedTrack.description ? sanitizeHTML(normalizedTrack.description) : normalizedTrack.description,
  });
}

/**
 * Sanitizes an array of tracks
 * @param {Array} tracks - Array of track objects
 * @returns {Array} Array of sanitized track objects
 */
export function sanitizeTracks(tracks) {
  if (!Array.isArray(tracks)) {
    return [];
  }
  
  return normalizeTrackMediaItems(tracks.map(sanitizeTrack));
}

/**
 * Sanitizes search results
 * @param {Object} results - Search results object
 * @returns {Object} Sanitized results
 */
export function sanitizeSearchResults(results) {
  if (!results || typeof results !== 'object') {
    return results;
  }
  
  return {
    ...results,
    videos: sanitizeTracks(results.videos || []),
    playlists: sanitizeMediaItems(results.playlists || []),
    channels: sanitizeMediaItems(results.channels || []),
  };
}

/**
 * Sanitizes localStorage data before use
 * This is a defense-in-depth measure - data should be sanitized before storage too
 * @param {string} key - localStorage key
 * @param {any} defaultValue - Default value if parsing fails
 * @returns {any} Sanitized parsed data
 */
export function safeParseAndSanitize(key, defaultValue) {
  try {
    const item = localStorage.getItem(key);
    if (!item) return defaultValue;
    
    const parsed = JSON.parse(item);
    
    // Sanitize based on data type
    if (Array.isArray(parsed)) {
      // Assume it's an array of tracks
      return sanitizeTracks(parsed);
    } else if (parsed && typeof parsed === 'object' && parsed.track) {
      // Assume it's a lastPlayed object
      return {
        ...parsed,
        track: sanitizeTrack(parsed.track)
      };
    }
    
    return parsed;
  } catch (error) {
    console.error(`Error parsing localStorage key "${key}":`, error);
    return defaultValue;
  }
}
