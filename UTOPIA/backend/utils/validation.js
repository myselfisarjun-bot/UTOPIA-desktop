/**
 * Input validation utilities for Utopia backend
 * Provides secure validation for user inputs to prevent injection attacks
 */

/**
 * Validates a YouTube video ID
 * YouTube video IDs are exactly 11 characters: alphanumeric, dash, underscore
 * @param {string} videoId - The video ID to validate
 * @returns {boolean} True if valid, false otherwise
 */
export function validateVideoId(videoId) {
  if (!videoId || typeof videoId !== 'string') {
    return false;
  }

  const regex = /^[a-zA-Z0-9_-]{11}$/;
  return regex.test(videoId);
}

/**
 * Extracts video ID from various YouTube URL formats
 * @param {string} url - YouTube URL
 * @returns {string} Extracted video ID
 * @throws {Error} If video ID cannot be extracted
 */
export function extractVideoId(url) {
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})(?=$|[&#])/,  // youtube.com/watch?v=ID
    /youtu\.be\/([a-zA-Z0-9_-]{11})(?=$|[/?#&])/,  // youtu.be/ID
    /embed\/([a-zA-Z0-9_-]{11})(?=$|[/?#&])/,  // youtube.com/embed/ID
    /\/v\/([a-zA-Z0-9_-]{11})(?=$|[/?#&])/  // youtube.com/v/ID
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match && match[1]) {
      return match[1];
    }
  }

  throw new Error('Could not extract video ID from URL');
}

/**
 * Validates and sanitizes a YouTube video URL
 * Also accepts bare video IDs (11 characters) and converts them to full URLs
 * @param {string} url - The URL or video ID to validate
 * @returns {string} Sanitized YouTube URL
 * @throws {Error} If URL is invalid
 */
export function validateVideoUrl(url) {
  if (!url || typeof url !== 'string') {
    throw new Error('Video URL is required');
  }

  // Check if input is a bare video ID (11 characters, alphanumeric with - and _)
  if (validateVideoId(url)) {
    // It's a bare video ID, convert to full URL
    return `https://www.youtube.com/watch?v=${url}`;
  }

  try {
    const parsed = new URL(url);

    // Only allow YouTube domains
    const allowedHosts = [
      'youtube.com',
      'www.youtube.com',
      'youtu.be',
      'm.youtube.com'
    ];

    if (!allowedHosts.includes(parsed.hostname)) {
      throw new Error('Invalid domain - only YouTube URLs are allowed');
    }

    // Extract and validate video ID
    const videoId = extractVideoId(url);
    if (!validateVideoId(videoId)) {
      throw new Error('Invalid video ID format');
    }

    // Return sanitized URL with only the video ID
    return `https://www.youtube.com/watch?v=${videoId}`;
  } catch (error) {
    if (error.message.includes('Invalid URL')) {
      throw new Error('Malformed URL');
    }
    throw error;
  }
}

/**
 * Validates a search query
 * @param {string} query - Search query to validate
 * @returns {string} Sanitized query
 * @throws {Error} If query is invalid
 */
export function validateSearchQuery(query) {
  if (!query || typeof query !== 'string') {
    throw new Error('Search query is required');
  }

  const trimmed = query.trim();

  if (trimmed.length < 1) {
    throw new Error('Search query too short');
  }

  if (trimmed.length > 100) {
    throw new Error('Search query too long (max 100 characters)');
  }

  // Remove potentially dangerous characters but allow common punctuation
  const sanitized = trimmed.replace(/[<>\"'`]/g, '');

  return sanitized;
}

/**
 * Validates maxResults parameter
 * @param {any} value - Value to validate
 * @param {number} defaultValue - Default value if invalid
 * @param {number} maxLimit - Maximum allowed value
 * @returns {number} Validated number between 1 and maxLimit
 */
export function validateMaxResults(value, defaultValue = 10, maxLimit = 50) {
  const num = parseInt(value, 10);

  if (isNaN(num)) {
    return defaultValue;
  }

  // Clamp between 1 and maxLimit
  return Math.max(1, Math.min(num, maxLimit));
}

/**
 * Validates audio quality parameter
 * @param {string} quality - Quality setting
 * @param {{ strict?: boolean }} options - When strict, explicit invalid values throw instead of defaulting
 * @returns {string} Validated quality ('low', 'medium', or 'high')
 * @throws {Error} If strict is true and an explicit quality value is invalid
 */
export function validateQuality(quality, options = {}) {
  const validQualities = ['low', 'medium', 'high'];

  if (!quality) {
    return 'medium'; // default
  }

  if (!validQualities.includes(quality)) {
    if (options.strict) {
      throw new Error(`Quality must be one of: ${validQualities.join(', ')}`);
    }
    return 'medium'; // default
  }

  return quality;
}

/**
 * Validates YouTube API key format
 * YouTube API keys are 39 characters starting with AIza
 * @param {string} apiKey - API key to validate
 * @returns {boolean} True if valid format
 */
export function validateApiKeyFormat(apiKey) {
  if (!apiKey || typeof apiKey !== 'string') {
    return false;
  }

  return /^AIza[a-zA-Z0-9_-]{35}$/.test(apiKey);
}

/**
 * Masks sensitive data for logging
 * @param {string} secret - Secret to mask
 * @param {number} visibleStart - Number of characters to show at start
 * @param {number} visibleEnd - Number of characters to show at end
 * @returns {string} Masked string
 */
export function maskSecret(secret, visibleStart = 10, visibleEnd = 4) {
  if (!secret || secret.length <= visibleStart + visibleEnd) {
    return '***';
  }

  return secret.substring(0, visibleStart) +
    '...' +
    secret.substring(secret.length - visibleEnd);
}
