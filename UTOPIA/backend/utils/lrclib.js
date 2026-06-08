import axios from 'axios';
import logger from './logger.js';

const LRCLIB_BASE = 'https://lrclib.net/api';
export const LYRICS_RESOLVER_VERSION = 'lyrics-v2';
const LRCLIB_TIMEOUT_MS = 12000;
const LRCLIB_FAST_TIMEOUT_MS = 9000;
const LRCLIB_SLOW_TIMEOUT_MS = 4000;
const MAX_LRCLIB_ATTEMPTS = 1;
const SEARCH_RESULT_LIMIT = 20;
const MIN_ACCEPT_SCORE = 0.68;
const MAX_SEARCH_REQUESTS = 2;

// User-Agent is required by LRCLIB
const client = axios.create({
    baseURL: LRCLIB_BASE,
    headers: {
        'User-Agent': 'UTOPIA Music Player/1.0.0 (https://github.com/utopia-music)',
    },
    timeout: LRCLIB_TIMEOUT_MS,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const recordLRCLIBTelemetry = (telemetry, event) => {
    if (!telemetry || !Array.isArray(telemetry.requests)) return;
    telemetry.requests.push(event);
};

const isRetryableLRCLIBError = (error) => (
    error.code === 'ECONNABORTED' ||
    error.code === 'ETIMEDOUT' ||
    error.code === 'ECONNRESET' ||
    error.code === 'EAI_AGAIN' ||
    error.message?.toLowerCase().includes('timeout') ||
    error.message?.toLowerCase().includes('socket disconnected')
);

async function lrclibGet(path, config = {}, telemetry = null) {
    let lastError;

    for (let attempt = 1; attempt <= MAX_LRCLIB_ATTEMPTS; attempt += 1) {
        const startedAt = Date.now();
        try {
            const response = await client.get(path, config);
            recordLRCLIBTelemetry(telemetry, {
                path,
                attempt,
                status: response.status,
                ok: true,
                elapsedMs: Date.now() - startedAt,
            });
            return response;
        } catch (error) {
            lastError = error;
            recordLRCLIBTelemetry(telemetry, {
                path,
                attempt,
                status: error.response?.status || null,
                code: error.code || null,
                ok: false,
                elapsedMs: Date.now() - startedAt,
                message: error.message,
            });

            if (error.response?.status === 404 || !isRetryableLRCLIBError(error) || attempt === MAX_LRCLIB_ATTEMPTS) {
                throw error;
            }

            await sleep(350 * attempt);
        }
    }

    throw lastError;
}

const normalizeUnicode = (text) => String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');

const collapseWhitespace = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const MEDIA_DECORATION_SOURCE = String.raw`(?:official\s*)?(?:(?:music|lyric|lyrics?|audio|visualizer|mv|hd|4k|video|remaster(?:ed)?|clean|explicit|sped\s*up|slowed(?:\s*\+\s*reverb)?|nightcore|karaoke|full\s*(?:video\s*)?song|full\s*song|status|whatsapp|loop(?:ed)?|edit|extended|shorts?)(?:\s+[^)\]}]*)?)`;
const MEDIA_DECORATION_BLOCK_PATTERN = new RegExp(`\\s*[\\[({]\\s*${MEDIA_DECORATION_SOURCE}\\s*[\\])}]\\s*`, 'gi');
const MEDIA_DECORATION_BLOCK_ONCE_PATTERN = new RegExp(`\\s*[\\[({]\\s*${MEDIA_DECORATION_SOURCE}\\s*[\\])}]\\s*`, 'i');
const stripYouTubeTypePrefix = (text) => collapseWhitespace(String(text || '').replace(/^(?:song|video|episode)\s*•\s*/i, ''));

const stripDecorations = (text) => {
    let value = stripYouTubeTypePrefix(normalizeUnicode(text)
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/\s+/g, ' ')
        .trim());

    value = value.replace(MEDIA_DECORATION_BLOCK_PATTERN, ' ');

    return collapseWhitespace(value
        .replace(/\bofficial\s+(?:music\s+)?video\b/gi, ' ')
        .replace(/\bofficial\s+audio\b/gi, ' ')
        .replace(/\bofficial\s+lyric(?:s)?\s+video\b/gi, ' ')
        .replace(/\blyric(?:s)?\s+video\b/gi, ' ')
        .replace(/\b(?:lyrics?|visualizer|audio|mv|music\s+video)\b/gi, ' ')
        .replace(/\b(?:HD|4K)\b/g, ' ')
        .replace(/\s+[-–—]\s*$/, ' '));
};

const cleanArtistName = (text) => collapseWhitespace(stripDecorations(text)
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .replace(/\bOfficial\b/gi, '')
    .replace(/\bChannel\b/gi, '')
    .replace(/\s+/g, ' '));

const splitDecoratedTrailingArtist = (title) => {
    const firstSegment = String(title || '').split('|')[0] || '';
    const decorationMatch = firstSegment.match(MEDIA_DECORATION_BLOCK_ONCE_PATTERN);
    if (!decorationMatch || decorationMatch.index === undefined) return null;

    const trackName = stripDecorations(firstSegment.slice(0, decorationMatch.index));
    const artistName = cleanArtistName(firstSegment.slice(decorationMatch.index + decorationMatch[0].length));

    if (!trackName || !artistName) return null;
    return { trackName, artistName };
};

const artistSearchVariants = (artistName) => {
    const cleanArtist = cleanArtistName(artistName);
    const connectorlessArtist = collapseWhitespace(cleanArtist
        .replace(/\s+(?:x|×)\s+/gi, ' ')
        .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+/gi, ' ')
        .replace(/\s*&\s*/g, ' ')
        .replace(/\s*\+\s*/g, ' '));

    return uniqueBy(
        [cleanArtist, connectorlessArtist].filter(Boolean),
        (artist) => comparisonText(artist)
    );
};

const splitArtistTitle = (title) => {
    const cleanTitle = collapseWhitespace(title);
    const separatorMatch = cleanTitle.match(/\s[-–—]\s/);
    if (!separatorMatch) return null;

    const separatorIndex = separatorMatch.index;
    const artist = cleanArtistName(cleanTitle.slice(0, separatorIndex));
    const track = stripDecorations(cleanTitle.slice(separatorIndex + separatorMatch[0].length));

    if (!artist || !track) return null;
    return { artistName: artist, trackName: track };
};

const isMetadataTitleSegment = (segment) => {
    const normalized = comparisonText(segment);

    return !normalized ||
        normalized === 'coke studio' ||
        normalized === 'coke studio pakistan' ||
        /^season \d+$/.test(normalized) ||
        /^episode \d+$/.test(normalized) ||
        /^chapter \d+$/.test(normalized);
};

const splitDelimitedTitle = (title) => {
    const segments = String(title || '')
        .split('|')
        .map((segment) => stripDecorations(segment))
        .filter(Boolean);

    if (segments.length < 3) return null;

    const contentSegments = segments.filter((segment) => !isMetadataTitleSegment(segment));
    if (contentSegments.length < 2) return null;

    const artistName = cleanArtistName(contentSegments[contentSegments.length - 1]);
    const trackName = stripDecorations(contentSegments[contentSegments.length - 2]);

    if (!trackName || !artistName) return null;
    return { trackName, artistName };
};

const uniqueBy = (items, keyFn) => {
    const seen = new Set();
    const result = [];

    for (const item of items) {
        const key = keyFn(item);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push(item);
    }

    return result;
};

const comparisonText = (text) => normalizeUnicode(text)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[_/,+|]/g, ' ')
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:official|lyrics?|lyric|video|audio|music|visualizer|hd|4k|remastered|remaster|feat|ft)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tokensFor = (text) => comparisonText(text)
    .split(' ')
    .filter((token) => token.length > 0);

const tokenCoverage = (source, target) => {
    const sourceTokens = tokensFor(source);
    const targetTokens = new Set(tokensFor(target));

    if (sourceTokens.length === 0) return 0;

    const matched = sourceTokens.filter((token) => targetTokens.has(token)).length;
    return matched / sourceTokens.length;
};

const titleSimilarity = (candidateTitle, resultTitle) => {
    const forward = tokenCoverage(candidateTitle, resultTitle);
    const backward = tokenCoverage(resultTitle, candidateTitle);
    return Math.max(forward, backward * 0.72);
};

const artistSimilarity = (candidateArtist, resultArtist, resultTitle) => {
    if (!candidateArtist) return 0.5;

    return Math.max(
        tokenCoverage(candidateArtist, resultArtist),
        tokenCoverage(resultArtist, candidateArtist),
        tokenCoverage(candidateArtist, resultTitle) * 0.85
    );
};

const durationScore = (resultDuration, targetDuration) => {
    if (!targetDuration || !resultDuration) return 0.35;

    const delta = Math.abs(Number(resultDuration) - Number(targetDuration));
    if (delta <= 2) return 1;
    if (delta <= 5) return 0.88;
    if (delta <= 10) return 0.62;
    if (delta <= 15) return 0.35;
    return -0.5;
};

const hasUsableLyrics = (result) => Boolean(result?.instrumental || result?.plainLyrics || result?.syncedLyrics);

export function deriveLyricsCandidates(input = {}) {
    const rawTrackName = collapseWhitespace(input.trackName || input.videoTitle || '');
    const rawArtistName = cleanArtistName(input.artistName || input.videoArtist || '');
    const albumName = collapseWhitespace(input.albumName || '');
    const parsedTitle = splitArtistTitle(rawTrackName);
    const parsedDecoratedTrailingArtist = splitDecoratedTrailingArtist(rawTrackName);
    const parsedDelimitedTitle = splitDelimitedTitle(rawTrackName);
    const strippedTrackName = stripDecorations(rawTrackName);
    const candidates = [];

    if (parsedTitle) {
        candidates.push({
            trackName: parsedTitle.trackName,
            artistName: parsedTitle.artistName,
            albumName,
        });
    }

    if (parsedDecoratedTrailingArtist) {
        candidates.push({
            trackName: parsedDecoratedTrailingArtist.trackName,
            artistName: parsedDecoratedTrailingArtist.artistName,
            albumName,
        });
    }

    if (parsedDelimitedTitle) {
        candidates.push({
            trackName: parsedDelimitedTitle.trackName,
            artistName: parsedDelimitedTitle.artistName,
            albumName,
        });
    }

    if (strippedTrackName && rawArtistName) {
        candidates.push({
            trackName: strippedTrackName,
            artistName: rawArtistName,
            albumName,
        });
    }

    if (parsedTitle && rawArtistName && comparisonText(parsedTitle.artistName) !== comparisonText(rawArtistName)) {
        candidates.push({
            trackName: parsedTitle.trackName,
            artistName: rawArtistName,
            albumName,
        });
    }

    if (strippedTrackName) {
        candidates.push({
            trackName: strippedTrackName,
            artistName: '',
            albumName,
        });
    }

    const uniqueCandidates = uniqueBy(
        candidates.filter((candidate) => candidate.trackName),
        (candidate) => `${comparisonText(candidate.trackName)}::${comparisonText(candidate.artistName)}`
    );

    const primary = uniqueCandidates[0] || {
        trackName: strippedTrackName,
        artistName: rawArtistName,
        albumName,
    };

    const searchQueries = uniqueBy(
        uniqueCandidates.flatMap((candidate) => {
            const queries = [];
            const artistVariants = artistSearchVariants(candidate.artistName);
            const connectorlessArtist = artistVariants.find((artist) => comparisonText(artist) !== comparisonText(candidate.artistName));

            if (connectorlessArtist) {
                queries.push(collapseWhitespace(`${candidate.trackName} ${connectorlessArtist}`));
                queries.push(candidate.trackName);
            }

            if (candidate.artistName) {
                queries.push(collapseWhitespace(`${candidate.artistName} ${candidate.trackName}`));
            }

            if (!connectorlessArtist) {
                queries.push(candidate.trackName);
            }

            if (candidate.artistName) {
                queries.push(collapseWhitespace(`${candidate.trackName} ${candidate.artistName}`));
            }

            if (connectorlessArtist) {
                queries.push(collapseWhitespace(`${connectorlessArtist} ${candidate.trackName}`));
            }

            return queries;
        }),
        (query) => comparisonText(query)
    ).filter(Boolean);

    return {
        primary,
        candidates: uniqueCandidates,
        searchQueries,
    };
}

const signatureParams = (candidate, duration, fallbackAlbumName = '') => ({
    track_name: candidate.trackName,
    artist_name: candidate.artistName,
    album_name: candidate.albumName || fallbackAlbumName || '',
    duration: Math.round(Number(duration) || 0),
});

export function buildLyricsRequestPlan(input = {}) {
    const trackDuration = Number(input.duration) || 0;
    const { primary, candidates, searchQueries } = deriveLyricsCandidates(input);
    const exactCandidate = candidates.find((candidate) => candidate.trackName && candidate.artistName && trackDuration > 0);
    const exactParams = exactCandidate
        ? signatureParams(exactCandidate, trackDuration, input.albumName)
        : null;

    return {
        primary,
        candidates,
        searchQueries,
        cachedExact: exactCandidate ? {
            path: '/get-cached',
            candidate: exactCandidate,
            params: exactParams,
        } : null,
        slowExact: exactCandidate ? {
            path: '/get',
            candidate: exactCandidate,
            params: exactParams,
        } : null,
        searchRequests: searchQueries.slice(0, MAX_SEARCH_REQUESTS).map((query) => ({
            path: '/search',
            params: { q: query },
        })),
    };
}

export function pickBestLyricsMatch(results, candidates, targetDuration) {
    if (!Array.isArray(results) || !Array.isArray(candidates) || candidates.length === 0) {
        return null;
    }

    let best = null;
    const hasArtistCandidate = candidates.some((candidate) => Boolean(candidate.artistName));

    for (const result of results.slice(0, SEARCH_RESULT_LIMIT)) {
        if (!hasUsableLyrics(result)) continue;

        for (const candidate of candidates) {
            const candidateTitleTokens = tokensFor(candidate.trackName);
            if (!candidate.artistName && hasArtistCandidate && candidateTitleTokens.length <= 2) {
                continue;
            }

            const resultTitle = result.trackName || result.name || '';
            const resultArtist = result.artistName || '';
            const titleScore = titleSimilarity(candidate.trackName, resultTitle);
            const artistScore = artistSimilarity(candidate.artistName, resultArtist, resultTitle);
            const directArtistScore = candidate.artistName
                ? Math.max(
                    tokenCoverage(candidate.artistName, resultArtist),
                    tokenCoverage(resultArtist, candidate.artistName)
                )
                : 0;
            const durScore = durationScore(result.duration, targetDuration);
            const durationDelta = targetDuration && result.duration
                ? Math.abs(Number(result.duration) - Number(targetDuration))
                : null;
            const needsArtistConfidence = Boolean(candidate.artistName) && candidateTitleTokens.length <= 2;

            if (titleScore < 0.68) continue;
            if (candidate.artistName && artistScore < 0.34) continue;
            if (needsArtistConfidence && artistScore < 0.58) continue;
            if (durationDelta !== null && durationDelta > 18) {
                const hasStrongDurationMismatchArtist = candidate.artistName
                    ? directArtistScore >= 0.58
                    : !hasArtistCandidate;
                if (titleScore < 0.92 || !hasStrongDurationMismatchArtist) continue;
            }

            const score = (titleScore * 0.54) +
                (artistScore * 0.30) +
                (durScore * 0.16) +
                (result.syncedLyrics ? 0.04 : 0);

            if (!best || score > best.score) {
                best = {
                    result,
                    score,
                    durationDelta,
                };
            }
        }
    }

    if (!best || best.score < MIN_ACCEPT_SCORE) {
        return null;
    }

    const syncedLyricsTrusted = Boolean(best.result.syncedLyrics) &&
        (best.durationDelta === null || best.durationDelta <= 5);

    return {
        ...best.result,
        syncedLyrics: syncedLyricsTrusted ? best.result.syncedLyrics : null,
        matchConfidence: Number(best.score.toFixed(3)),
        syncedLyricsTrusted,
    };
}

/**
 * Get lyrics from LRCLIB using exact track signature
 * @param {string} trackName - Track title
 * @param {string} artistName - Artist name
 * @param {string} albumName - Album name (optional)
 * @param {number} duration - Track duration in seconds
 * @returns {Promise<{syncedLyrics: string|null, plainLyrics: string|null, instrumental: boolean, source: string}|null>}
 */
export async function getLyricsFromLRCLIB(trackName, artistName, albumName, duration, options = {}) {
    return getLyricsBySignature('/get', trackName, artistName, albumName, duration, 'LRCLIB', LRCLIB_SLOW_TIMEOUT_MS, options);
}

export async function getCachedLyricsFromLRCLIB(trackName, artistName, albumName, duration, options = {}) {
    return getLyricsBySignature('/get-cached', trackName, artistName, albumName, duration, 'LRCLIB (cached)', LRCLIB_FAST_TIMEOUT_MS, options);
}

async function getLyricsBySignature(path, trackName, artistName, albumName, duration, source, timeout, options = {}) {
    try {
        if (!trackName || !artistName || !duration) {
            return null;
        }

        const params = {
            track_name: trackName,
            artist_name: artistName,
            duration: Math.round(duration),
        };

        params.album_name = albumName || '';

        logger.info(`[${source}] Fetching lyrics for: "${trackName}" by ${artistName}`);
        const startedAt = Date.now();
        const { data } = await lrclibGet(path, { params, timeout }, options.telemetry);

        if (data) {
            logger.info(`[${source}] Found lyrics for: "${trackName}" (synced: ${!!data.syncedLyrics}, ${Date.now() - startedAt}ms)`);
            return {
                syncedLyrics: data.syncedLyrics || null,
                plainLyrics: data.plainLyrics || null,
                instrumental: data.instrumental || false,
                source,
                id: data.id,
                trackName: data.trackName,
                artistName: data.artistName,
                albumName: data.albumName,
                duration: data.duration,
            };
        }

        return null;
    } catch (error) {
        if (error.response?.status === 404) {
            logger.warn(`[${source}] No exact match for: "${trackName}" by ${artistName}`);
            return null;
        }
        logger.error(`[${source}] Error fetching lyrics: ${error.message}`);
        return null;
    }
}

/**
 * Search for lyrics in LRCLIB using keywords
 * @param {string} query - Search query (e.g., "artist trackname")
 * @returns {Promise<Array|null>}
 */
export async function searchLyricsLRCLIB(query, options = {}) {
    try {
        const params = typeof query === 'string'
            ? { q: collapseWhitespace(query) }
            : Object.fromEntries(
                Object.entries(query || {})
                    .map(([key, value]) => [key, collapseWhitespace(value)])
                    .filter(([, value]) => Boolean(value))
            );
        if (Object.keys(params).length === 0) return null;

        const searchLabel = params.q || [params.track_name, params.artist_name, params.album_name].filter(Boolean).join(' / ');
        logger.info(`[LRCLIB] Searching for: "${searchLabel}"`);
        const startedAt = Date.now();
        const { data } = await lrclibGet('/search', {
            params,
            timeout: LRCLIB_FAST_TIMEOUT_MS,
        }, options.telemetry);

        if (data && data.length > 0) {
            logger.info(`[LRCLIB] Found ${data.length} results for: "${searchLabel}" (${Date.now() - startedAt}ms)`);
            return data.map((result) => ({
                ...result,
                source: 'LRCLIB (search)',
            }));
        }

        return null;
    } catch (error) {
        logger.error(`[LRCLIB] Search error: ${error.message}`);
        return null;
    }
}

/**
 * Parse LRC format lyrics into timed array
 * @param {string} lrcString - LRC format lyrics string
 * @returns {Array<{time: number, text: string}>}
 */
export function parseLRCToTimedArray(lrcString) {
    if (!lrcString) return [];

    const lines = lrcString.split('\n');
    const result = [];

    // LRC format: [mm:ss.xx], [m:ss.x], or [mm:ss]
    const timeRegex = /\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;

    for (const line of lines) {
        const matches = [...line.matchAll(timeRegex)];
        const text = line.replace(timeRegex, '').trim();

        if (matches.length > 0 && text) {
            for (const match of matches) {
                const minutes = parseInt(match[1], 10);
                const seconds = parseInt(match[2], 10);
                const milliseconds = parseInt((match[3] || '0').padEnd(3, '0'), 10);
                const time = minutes * 60 + seconds + milliseconds / 1000;

                result.push({ time, text });
            }
        }
    }

    // Sort by time in case of multiple timestamps per line
    result.sort((a, b) => a.time - b.time);

    return result;
}

/**
 * Get lyrics with fallback chain: LRCLIB exact -> LRCLIB search -> null
 * @param {string} trackName 
 * @param {string} artistName 
 * @param {string} albumName 
 * @param {number} duration 
 * @returns {Promise<Object|null>}
 */
export async function getLyricsAggregated(trackName, artistName, albumName, duration) {
    const input = typeof trackName === 'object'
        ? trackName
        : { trackName, artistName, albumName, duration };
    const options = typeof trackName === 'object'
        ? (artistName || {})
        : {};
    const providers = {
        getCachedLyricsFromLRCLIB,
        searchLyricsLRCLIB,
        getLyricsFromLRCLIB,
        ...(options.providers || {}),
    };
    const trackDuration = Number(input.duration) || 0;
    const plan = buildLyricsRequestPlan(input);
    const fastTasks = [
        ...(plan.cachedExact ? [async () => providers.getCachedLyricsFromLRCLIB(
            plan.cachedExact.candidate.trackName,
            plan.cachedExact.candidate.artistName,
            plan.cachedExact.candidate.albumName || input.albumName,
            trackDuration,
            { telemetry: options.telemetry }
        )] : []),
        ...plan.searchRequests.map((request) => async () => providers.searchLyricsLRCLIB(request.params, { telemetry: options.telemetry })),
    ];

    const fastMatch = await firstAcceptedLyricsMatch(fastTasks, plan.candidates, trackDuration);
    if (fastMatch?.syncedLyrics) {
        logger.info(`[LRCLIB] Using fast scored match: "${fastMatch.trackName}" by ${fastMatch.artistName} (${fastMatch.matchConfidence})`);
        return {
            ...fastMatch,
            instrumental: fastMatch.instrumental || false,
        };
    }

    let slowExactMatch = null;
    if (options.allowSlowExact === true && plan.slowExact) {
        const slowExactResult = await providers.getLyricsFromLRCLIB(
            plan.slowExact.candidate.trackName,
            plan.slowExact.candidate.artistName,
            plan.slowExact.candidate.albumName || input.albumName,
            trackDuration,
            { telemetry: options.telemetry }
        );
        slowExactMatch = slowExactResult
            ? pickBestLyricsMatch([slowExactResult], [plan.slowExact.candidate], trackDuration)
            : null;
    }

    if (slowExactMatch?.syncedLyrics) {
        return {
            ...slowExactMatch,
            instrumental: slowExactMatch.instrumental || false,
        };
    }

    const bestMatch = slowExactMatch || fastMatch;

    if (bestMatch) {
        logger.info(`[LRCLIB] Using scored match: "${bestMatch.trackName}" by ${bestMatch.artistName} (${bestMatch.matchConfidence})`);
        return {
            ...bestMatch,
            instrumental: bestMatch.instrumental || false,
        };
    }

    return null;
}

export function summarizeLyricsTelemetry(telemetry = {}) {
    const requests = Array.isArray(telemetry.requests) ? telemetry.requests : [];
    const failures = requests.filter((request) => !request.ok && request.status !== 404);

    return {
        totalRequests: requests.length,
        successCount: requests.filter((request) => request.ok).length,
        notFoundCount: requests.filter((request) => request.status === 404).length,
        failureCount: failures.length,
        rateLimited: failures.some((request) => request.status === 429),
        timeoutCount: failures.filter((request) => request.code === 'ECONNABORTED' || request.code === 'ETIMEDOUT').length,
        elapsedMs: requests.reduce((total, request) => total + (Number(request.elapsedMs) || 0), 0),
    };
}

async function firstAcceptedLyricsMatch(taskFactories, candidates, trackDuration) {
    const pending = taskFactories.map((taskFactory, index) => ({
        index,
        promise: taskFactory()
            .then((results) => ({ index, results }))
            .catch((error) => {
                logger.warn(`[LRCLIB] Candidate request failed: ${error.message}`);
                return { index, results: null };
            }),
    }));
    const mergedResults = [];
    let bestMatch = null;

    while (pending.length > 0) {
        const { index, results } = await Promise.race(pending.map((item) => item.promise));
        const pendingIndex = pending.findIndex((item) => item.index === index);
        if (pendingIndex >= 0) {
            pending.splice(pendingIndex, 1);
        }

        const normalizedResults = Array.isArray(results)
            ? results
            : results
                ? [results]
                : [];
        mergedResults.push(...normalizedResults);

        const uniqueResults = uniqueBy(
            mergedResults,
            (result) => `${result.id || ''}::${comparisonText(result.trackName)}::${comparisonText(result.artistName)}::${result.duration || ''}`
        );
        const currentBest = pickBestLyricsMatch(uniqueResults, candidates, trackDuration);
        if (currentBest) {
            bestMatch = currentBest;
            if (currentBest.syncedLyrics) return currentBest;
        }
    }

    return bestMatch;
}

export default {
    LYRICS_RESOLVER_VERSION,
    buildLyricsRequestPlan,
    deriveLyricsCandidates,
    pickBestLyricsMatch,
    getCachedLyricsFromLRCLIB,
    getLyricsFromLRCLIB,
    searchLyricsLRCLIB,
    parseLRCToTimedArray,
    getLyricsAggregated,
    summarizeLyricsTelemetry,
};
