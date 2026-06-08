import { LYRICS_RESOLVER_VERSION } from './lrclib.js';

export const LYRICS_SUCCESS_TTL_SECONDS = 86400;
export const LYRICS_NOT_FOUND_TTL_SECONDS = 1800;
export const LYRICS_PROVIDER_ERROR_TTL_SECONDS = 60;

export const normalizeLyricsCachePart = (value) => String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const createLyricsCacheKey = ({ videoId, trackName, artistName, rawTitle, rawArtist, duration }) => [
    LYRICS_RESOLVER_VERSION,
    normalizeLyricsCachePart(videoId),
    normalizeLyricsCachePart(trackName || rawTitle),
    normalizeLyricsCachePart(artistName || rawArtist),
    Number.isFinite(Number(duration)) ? Math.round(Number(duration)) : 0,
].join('::');

const normalizeResult = (result) => {
    const status = Number(result?.status) || 200;
    const body = result?.body && typeof result.body === 'object'
        ? result.body
        : result || {};
    const cacheTtlSeconds = Number(result?.cacheTtlSeconds) || 0;

    return {
        status,
        body,
        cacheTtlSeconds,
    };
};

const normalizeCachedResult = (cached) => {
    if (!cached) return null;

    if (Number.isInteger(cached.status) && cached.body && typeof cached.body === 'object') {
        return {
            status: cached.status,
            body: cached.body,
            cacheTtlSeconds: Number(cached.cacheTtlSeconds) || 0,
        };
    }

    return {
        status: 200,
        body: cached,
        cacheTtlSeconds: 0,
    };
};

export class LyricsRequestCoordinator {
    constructor(cache) {
        this.cache = cache;
        this.inFlight = new Map();
    }

    getCachedResult(cacheKey) {
        return normalizeCachedResult(this.cache.get(cacheKey));
    }

    async resolve(cacheKey, resolver) {
        const cached = this.getCachedResult(cacheKey);
        if (cached) {
            return {
                ...cached,
                cacheHit: true,
                deduped: false,
            };
        }

        const existing = this.inFlight.get(cacheKey);
        if (existing) {
            const result = await existing;
            return {
                ...result,
                cacheHit: false,
                deduped: true,
            };
        }

        const pending = Promise.resolve()
            .then(resolver)
            .then((rawResult) => {
                const result = normalizeResult(rawResult);
                if (result.cacheTtlSeconds > 0) {
                    this.cache.set(cacheKey, {
                        status: result.status,
                        body: result.body,
                        cacheTtlSeconds: result.cacheTtlSeconds,
                    }, result.cacheTtlSeconds);
                }
                return result;
            });

        this.inFlight.set(cacheKey, pending);

        try {
            const result = await pending;
            return {
                ...result,
                cacheHit: false,
                deduped: false,
            };
        } finally {
            if (this.inFlight.get(cacheKey) === pending) {
                this.inFlight.delete(cacheKey);
            }
        }
    }
}

export default LyricsRequestCoordinator;
