import { Innertube, UniversalCache } from 'youtubei.js';

export const CACHE_TTLS = {
    QUICK_PICKS: 5 * 60 * 1000, // 5 minutes
    RECENTLY_PLAYED: 60 * 1000, // 1 minute
    RECOMMENDATIONS: 30 * 60 * 1000, // 30 minutes
    NEW_RELEASES: 24 * 60 * 60 * 1000, // 24 hours
};

class InnertubeClient {
    constructor() {
        this.client = null;
        this.cache = new UniversalCache(false); // Persistent cache disabled for now to avoid FS issues in browser env if not configured
        this.lastFetched = {};
        this.initPromise = null;
    }

    async initialize() {
        if (this.client) return this.client;

        // Prevent multiple simultaneous init calls
        if (this.initPromise) return this.initPromise;

        this.initPromise = (async () => {
            try {
                this.client = await Innertube.create({
                    cache: this.cache,
                    generate_session_locally: true,
                    fetch_options: {
                        headers: {
                            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                            'Origin': 'https://music.youtube.com',
                            'Referer': 'https://music.youtube.com/'
                        },
                    },
                });
                return this.client;
            } catch (error) {
                console.error('[InnertubeClient] Initialization failed:', error);
                this.initPromise = null; // Reset so we can try again
                throw error;
            }
        })();

        return this.initPromise;
    }

    // Cache key generator
    getCacheKey(endpoint, params) {
        return `${endpoint}:${JSON.stringify(params)}`;
    }

    // Check if cache is valid
    isCacheValid(key, ttl) {
        const lastFetch = this.lastFetched[key];
        if (!lastFetch) return false;
        return (Date.now() - lastFetch) < ttl;
    }

    // Rate limiting helper
    async requestWithBackoff(fn, maxRetries = 3) {
        for (let i = 0; i < maxRetries; i++) {
            try {
                return await fn();
            } catch (error) {
                if ((error?.status === 429 || error?.code === 429) && i < maxRetries - 1) {
                    const waitTime = Math.pow(2, i) * 1000;
                    console.warn(`[InnertubeClient] Rate limited. Retrying in ${waitTime}ms...`);
                    await new Promise(resolve => setTimeout(resolve, waitTime));
                } else {
                    throw error;
                }
            }
        }
    }
}

export default new InnertubeClient();
