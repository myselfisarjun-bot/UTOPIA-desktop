/**
 * InnerTube Configuration for ANDROID_MUSIC Client
 * 
 * This configuration enables high-quality audio streaming (256kbps)
 * using YouTube's Android Music client context.
 * 
 * API key is loaded from environment variables - never hardcode.
 */

// Load API key from environment
const API_KEY = process.env.INNERTUBE_API_KEY || process.env.YT_API_KEY || '';

// Client metadata overrides (set in .env when YouTube updates)
const CLIENT_VERSION = process.env.YT_ANDROID_MUSIC_CLIENT_VERSION ||
    process.env.INNERTUBE_CLIENT_VERSION ||
    '9.02.50';
const USER_AGENT = process.env.YT_ANDROID_MUSIC_USER_AGENT ||
    'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; en_US; Pixel 8) gzip';

const OS_VERSION = process.env.YT_ANDROID_OS_VERSION || '14';
const DEVICE_MODEL = process.env.YT_ANDROID_DEVICE_MODEL || 'Pixel 8';
const DEVICE_MAKE = process.env.YT_ANDROID_DEVICE_MAKE || 'Google';

/**
 * Core InnerTube configuration
 */
export const INNERTUBE_CONFIG = {
    // API endpoints
    INNERTUBE_API: 'https://music.youtube.com/youtubei/v1',
    PLAYER_ENDPOINT: '/player',

    // API authentication
    API_KEY: API_KEY,

    // Client identification - ANDROID_MUSIC client
    CLIENT_NAME: 'ANDROID_MUSIC',
    CLIENT_VERSION: CLIENT_VERSION, // Override via env when needed

    // Platform identifiers matching real Android device
    PLATFORM: 'MOBILE',
    OS_NAME: 'Android',
    OS_VERSION: OS_VERSION,
    DEVICE_MODEL: DEVICE_MODEL,
    DEVICE_MAKE: DEVICE_MAKE,

    // User agent matching Android Music app
    USER_AGENT: USER_AGENT,

    // Preferred audio quality itags (highest quality first)
    // 251 = Opus 160kbps, 140 = AAC 128kbps, 250 = Opus 70kbps, 249 = Opus 50kbps
    PREFERRED_AUDIO_ITAGS: [251, 140, 250, 249],

    // Timeouts and TTLs
    REQUEST_TIMEOUT_MS: 15000,      // 15 second timeout for API requests
    CIPHER_TTL_MS: 24 * 60 * 60 * 1000,  // 24 hours for cipher cache
    URL_TTL_MS: 6 * 60 * 60 * 1000,      // 6 hours for stream URL cache

    // Content language
    HL: 'en',
    GL: 'US',
};

/**
 * Mutable state for runtime values
 */
export const INNERTUBE_STATE = {
    visitorData: null,
    poToken: null,
    signatureTimestamp: 19950, // Default, updated from base.js
};

/**
 * Build client context for API requests
 */
export function buildClientContext(visitorData = null) {
    return {
        context: {
            client: {
                clientName: INNERTUBE_CONFIG.CLIENT_NAME,
                clientVersion: INNERTUBE_CONFIG.CLIENT_VERSION,
                androidSdkVersion: 34,
                osName: INNERTUBE_CONFIG.OS_NAME,
                osVersion: INNERTUBE_CONFIG.OS_VERSION,
                platform: INNERTUBE_CONFIG.PLATFORM,
                deviceMake: INNERTUBE_CONFIG.DEVICE_MAKE,
                deviceModel: INNERTUBE_CONFIG.DEVICE_MODEL,
                hl: INNERTUBE_CONFIG.HL,
                gl: INNERTUBE_CONFIG.GL,
                visitorData: visitorData || INNERTUBE_STATE.visitorData,
            },
            user: {
                lockedSafetyMode: false,
            },
        },
    };
}

/**
 * Build request headers for API calls
 */
export function buildRequestHeaders(visitorData = null) {
    return {
        'Content-Type': 'application/json',
        'User-Agent': INNERTUBE_CONFIG.USER_AGENT,
        'X-Goog-Api-Key': INNERTUBE_CONFIG.API_KEY,
        'X-YouTube-Client-Name': '21', // ANDROID_MUSIC client ID
        'X-YouTube-Client-Version': INNERTUBE_CONFIG.CLIENT_VERSION,
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        ...(visitorData && { 'X-Goog-Visitor-Id': visitorData }),
    };
}

export default INNERTUBE_CONFIG;
