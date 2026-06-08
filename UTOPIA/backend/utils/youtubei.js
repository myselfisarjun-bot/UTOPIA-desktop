import axios from 'axios';

// YouTube Innertube API client for search and video metadata
// This uses the public Innertube API endpoint that YouTube's web player uses

const INNERTUBE_BASE = 'https://www.youtube.com/youtubei/v1';

// Standard web client context - required for all Innertube requests
export const youtubeiContext = {
    context: {
        client: {
            clientName: 'WEB',
            clientVersion: '2.20231219.04.00',
            hl: 'en',
            gl: 'US',
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        user: {
            lockedSafetyMode: false,
        }
    }
};

// YouTube Music client context - much better for music search relevance
export const musicContext = {
    context: {
        client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20231219.01.00',
            hl: 'en',
            gl: 'US',
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        user: {
            lockedSafetyMode: false,
        }
    }
};

/**
 * Creates an axios client configured for YouTube Innertube API
 * @param {string} apiKey - YouTube API key
 * @param {Object} context - Optional context to derive names/versions from
 * @returns {import('axios').AxiosInstance}
 */
export const createYoutubeiClient = (apiKey, context = null) => {
    const clientName = context?.context?.client?.clientName === 'WEB_REMIX' ? '67' : '1';
    const clientVersion = context?.context?.client?.clientVersion || '2.20231219.04.00';

    return axios.create({
        baseURL: INNERTUBE_BASE,
        params: {
            key: apiKey,
            prettyPrint: false,
        },
        headers: {
            'Content-Type': 'application/json',
            'X-YouTube-Client-Name': clientName,
            'X-YouTube-Client-Version': clientVersion,
            'Origin': 'https://www.youtube.com',
            'Referer': 'https://www.youtube.com/',
            'User-Agent': context?.context?.client?.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        timeout: 15000,
    });
};

/**
 * Pick best thumbnails from an array of thumbnail objects
 * @param {Array<{url: string, width: number, height: number}>} thumbnails
 * @returns {{high: string|null, mid: string|null}}
 */
export const pickThumbnails = (thumbnails = []) => {
    if (!thumbnails || thumbnails.length === 0) {
        return { high: null, mid: null };
    }

    // Sort by width (resolution) descending
    const sorted = [...thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0));

    // Pick highest resolution for high quality
    const high = sorted[0]?.url || null;

    // Pick medium resolution (around 320-480px width) for thumbnails
    const mid = sorted.find(t => t.width && t.width >= 320 && t.width <= 480)?.url
        || sorted.find(t => t.width && t.width >= 200)?.url
        || sorted[Math.min(1, sorted.length - 1)]?.url
        || high;

    return { high, mid };
};

export default {
    createYoutubeiClient,
    pickThumbnails,
    youtubeiContext,
    musicContext,
};
