/**
 * Stream URL Cache - Caches resolved YouTube stream URLs
 * 
 * Uses yt-dlp as the production resolver by default.
 * Optional Android probing can be enabled through ENABLE_ANDROID_RESOLVER=true.
 * 
 * OPTIMIZED: Persistent disk caching + parallel engine resolution for low latency
 * 
 * Resolution time: ~100-300ms (cached), provider-dependent for fresh yt-dlp resolution.
 */

import { Innertube, UniversalCache, Platform } from 'youtubei.js';
import { INNERTUBE_CONFIG } from '../src/config/innertube.config.js';
// Cookies removed - not needed for standard content
import { spawn } from 'child_process';
import { getToolPaths, getCookiePath, getCookieArgs, getYtDlpJsRuntimeArgs, getYtDlpRemoteComponentsArgs, getYtDlpExtractorArgs } from './tools.js';
import { parseCookies } from './cookieUtils.js';
import logger from './logger.js';
import vm from 'vm';
import fs from 'fs';
import path from 'path';

const DEFAULT_WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DEFAULT_ANDROID_UA = 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip';
const STREAM_URL_EXPIRY_SAFETY_MARGIN_MS = 5 * 60 * 1000;
export const STREAM_RESOURCE_VARIANTS = Object.freeze({
    DEFAULT: 'default',
    SEEKABLE: 'seekable',
});

const CLIENT_OVERRIDES = {
    ANDROID: {
        version: process.env.YT_ANDROID_CLIENT_VERSION,
        userAgent: process.env.YT_ANDROID_USER_AGENT || DEFAULT_ANDROID_UA
    },
    ANDROID_MUSIC: {
        version: process.env.YT_ANDROID_MUSIC_CLIENT_VERSION || INNERTUBE_CONFIG.CLIENT_VERSION,
        userAgent: process.env.YT_ANDROID_MUSIC_USER_AGENT || INNERTUBE_CONFIG.USER_AGENT
    },
    WEB: {
        version: process.env.YT_WEB_CLIENT_VERSION,
        userAgent: process.env.YT_WEB_USER_AGENT || DEFAULT_WEB_UA
    },
    WEB_EMBEDDED_PLAYER: {
        version: process.env.YT_WEB_EMBEDDED_CLIENT_VERSION,
        userAgent: process.env.YT_WEB_EMBEDDED_USER_AGENT || DEFAULT_WEB_UA
    },
    TVHTML5: {
        version: process.env.YT_TV_CLIENT_VERSION,
        userAgent: process.env.YT_TV_USER_AGENT || DEFAULT_WEB_UA
    }
};

const applyClientOverrides = (instance, clientType) => {
    const overrides = CLIENT_OVERRIDES[clientType];
    if (!overrides || !instance?.session?.context?.client) return;
    if (overrides.version) {
        instance.session.context.client.clientVersion = overrides.version;
    }
    if (overrides.userAgent) {
        instance.session.context.client.userAgent = overrides.userAgent;
    }
};

// ===== PERSISTENT CACHE SETUP =====
const CACHE_DIR = path.resolve('./cache');
const CACHE_FILE = path.join(CACHE_DIR, 'stream_urls.json');

// Ensure cache directory exists
if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
}

// In-memory cache: videoId -> { url, duration, quality, expiry, resolvedAt, engine }
const urlCache = new Map();

export const getStreamCacheKey = (videoId, quality = 'medium', variant = 'default') => (
    variant === 'default' ? `${videoId}:${quality}` : `${videoId}:${quality}:${variant}`
);

const isAudioStreamUrl = (url) => {
    try {
        const mime = new URL(url).searchParams.get('mime');
        return !mime || mime.toLowerCase().startsWith('audio/');
    } catch (error) {
        return false;
    }
};

export const getEmbeddedStreamUrlExpiryMs = (url) => {
    try {
        const expireSeconds = Number.parseInt(new URL(url).searchParams.get('expire') || '', 10);
        return Number.isFinite(expireSeconds) && expireSeconds > 0 ? expireSeconds * 1000 : null;
    } catch (error) {
        return null;
    }
};

export const getEffectiveCacheEntryExpiryMs = (entry) => {
    const expiry = Number(entry?.expiry ?? entry?.expiresAt);
    if (!Number.isFinite(expiry)) return null;

    const embeddedExpiry = typeof entry?.url === 'string' ? getEmbeddedStreamUrlExpiryMs(entry.url) : null;
    return Number.isFinite(embeddedExpiry)
        ? Math.min(expiry, embeddedExpiry - STREAM_URL_EXPIRY_SAFETY_MARGIN_MS)
        : expiry;
};

export const isFreshCacheEntry = (entry, now = Date.now()) => {
    const effectiveExpiry = getEffectiveCacheEntryExpiryMs(entry);

    return Boolean(
        entry &&
        Number.isFinite(effectiveExpiry) &&
        effectiveExpiry > now &&
        typeof entry.url === 'string' &&
        entry.url.startsWith('http') &&
        isAudioStreamUrl(entry.url)
    );
};

export const filterFreshCacheEntries = (entries, now = Date.now()) => (
    entries.filter(([key, entry]) => key && isFreshCacheEntry(entry, now))
);

export const toFreshCacheObject = (entries, now = Date.now()) => (
    Object.fromEntries(filterFreshCacheEntries(entries, now))
);

const pruneExpiredCacheEntries = (now = Date.now()) => {
    let pruned = 0;
    for (const [key, entry] of urlCache.entries()) {
        if (!isFreshCacheEntry(entry, now)) {
            urlCache.delete(key);
            pruned += 1;
        }
    }
    return pruned;
};

// Load persistent cache on startup
const loadPersistentCache = () => {
    try {
        if (fs.existsSync(CACHE_FILE)) {
            const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
            const now = Date.now();
            const entries = Object.entries(data);
            const freshEntries = filterFreshCacheEntries(entries, now);
            const expired = entries.length - freshEntries.length;

            for (const [key, entry] of freshEntries) {
                urlCache.set(key, entry);
            }

            if (expired > 0) {
                fs.writeFileSync(CACHE_FILE, JSON.stringify(toFreshCacheObject(entries, now), null, 2));
            }

            logger.info(`[StreamUrlCache] Loaded ${freshEntries.length} cached URLs from disk (${expired} expired)`);
        }
    } catch (error) {
        logger.warn('[StreamUrlCache] Failed to load persistent cache:', error.message);
    }
};

// Save cache to disk (debounced)
let saveTimeout = null;
const savePersistentCache = () => {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        try {
            const pruned = pruneExpiredCacheEntries();
            const data = Object.fromEntries(urlCache.entries());
            fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2));
            logger.info(`[StreamUrlCache] Saved ${urlCache.size} URLs to disk cache${pruned > 0 ? ` (${pruned} expired pruned)` : ''}`);
        } catch (error) {
            logger.warn('[StreamUrlCache] Failed to save persistent cache:', error.message);
        }
    }, 1000); // Debounce by 1 second
};

// Load cache on module initialization
loadPersistentCache();


// Innertube clients by type (WEB/ANDROID/etc)
const innertubePromises = new Map();

// Initialize Innertube - ANDROID client gets FRESH instance each time to avoid stale sessions
// Other clients can remain cached (but may also need this fix)
const getInnertube = async (clientType = 'ANDROID') => {
    const cookiePath = getCookiePath();
    const cookieString = parseCookies(cookiePath);

    // ANDROID client: ALWAYS create fresh instance to avoid 403 errors from stale sessions
    if (clientType === 'ANDROID') {
        logger.info(`[StreamUrlCache] Creating FRESH Innertube (${clientType})... ${cookieString ? '(with cookies)' : ''}`);
        const instance = await Innertube.create({
            cache: new UniversalCache(false),
            generate_session_locally: true,
            client_type: clientType,
            gl: 'US',
            hl: 'en',
            cookie: cookieString || undefined
        });
        applyClientOverrides(instance, clientType);
        logger.info(`[StreamUrlCache] Fresh ANDROID instance created`);
        return instance;
    }

    // Other clients: use cached instances
    if (innertubePromises.has(clientType)) return innertubePromises.get(clientType);

    const initPromise = (async () => {
        try {
            logger.info(`[StreamUrlCache] Initializing Innertube (${clientType})... ${cookieString ? '(with cookies)' : ''}`);
            const instance = await Innertube.create({
                cache: new UniversalCache(false),
                generate_session_locally: true,
                client_type: clientType,
                gl: 'US',
                hl: 'en',
                cookie: cookieString || undefined
            });

            applyClientOverrides(instance, clientType);
            const ua = instance.session.context.client.userAgent || DEFAULT_WEB_UA;
            logger.info(`[StreamUrlCache] Innertube instance initialized (${clientType}) with UA: ${ua.substring(0, 30)}...`);
            return instance;
        } catch (error) {
            innertubePromises.delete(clientType); // Reset on failure
            logger.error('[StreamUrlCache] Failed to initialize Innertube', { error: error.message, clientType });
            throw error;
        }
    })();

    innertubePromises.set(clientType, initPromise);
    return initPromise;
};

// TTL: 6 hours (matches YouTube URL validity approx)
const URL_TTL_MS = 6 * 60 * 60 * 1000;

// Pending resolutions to prevent duplicate concurrent requests
const pendingResolutions = new Map();

export const createProviderCircuitBreaker = ({ threshold = 3, cooldownMs = 5 * 60 * 1000, now = Date.now } = {}) => {
    let failureCount = 0;
    let openUntil = 0;

    const resetIfExpired = () => {
        if (openUntil > 0 && now() >= openUntil) {
            failureCount = 0;
            openUntil = 0;
        }
    };

    return {
        isOpen() {
            resetIfExpired();
            return openUntil > now();
        },
        recordFailure() {
            failureCount += 1;
            if (failureCount >= threshold) {
                openUntil = now() + cooldownMs;
            }
        },
        recordSuccess() {
            failureCount = 0;
            openUntil = 0;
        },
        getStatus() {
            resetIfExpired();
            return {
                failureCount,
                open: openUntil > now(),
                openUntil,
            };
        },
    };
};

const createAbortError = () => {
    const error = new Error('Operation aborted');
    error.name = 'AbortError';
    return error;
};

const createYtdlpResolveTimeoutError = () => {
    const error = new Error('yt-dlp timed out while resolving stream URL');
    error.code = 'YTDLP_RESOLVE_TIMEOUT';
    return error;
};

const createStreamResolutionFailureError = (videoId, cause) => {
    const causeMessage = cause?.message || 'unknown resolver error';
    const error = new Error(`Stream URL resolution failed for ${videoId}: ${causeMessage}`);
    error.code = 'STREAM_URL_RESOLUTION_FAILED';
    error.cause = cause;
    return error;
};

export const isResolverAbortError = (error) => (
    error?.name === 'AbortError' ||
    error?.code === 'ABORT_ERR' ||
    /aborted/i.test(error?.message || '')
);

const throwIfAborted = (signal) => {
    if (signal?.aborted) {
        throw createAbortError();
    }
};

export const terminateResolverProcessTree = (proc, signal = 'SIGTERM') => {
    if (!proc?.pid) return Promise.resolve();

    if (process.platform === 'win32') {
        return new Promise((resolve) => {
            const killer = spawn('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], {
                stdio: 'ignore',
                windowsHide: true,
            });

            killer.on('error', () => {
                try {
                    if (!proc.killed) proc.kill(signal);
                } catch (error) {
                    // Process is already gone or cannot be signaled.
                }
                resolve();
            });
            killer.on('close', () => resolve());
        });
    }

    try {
        if (!proc.killed) proc.kill(signal);
    } catch (error) {
        // Process is already gone or cannot be signaled.
    }
    return Promise.resolve();
};

export const waitForPendingResolution = (pendingPromise, { signal } = {}) => {
    if (!signal) return pendingPromise;
    if (signal.aborted) return Promise.reject(createAbortError());

    return new Promise((resolve, reject) => {
        const cleanup = () => {
            signal.removeEventListener?.('abort', handleAbort);
        };
        const handleAbort = () => {
            cleanup();
            reject(createAbortError());
        };

        signal.addEventListener?.('abort', handleAbort, { once: true });
        pendingPromise.then(
            value => {
                cleanup();
                resolve(value);
            },
            error => {
                cleanup();
                reject(error);
            }
        );
    });
};

const LIMITER_PRIORITY = {
    high: 0,
    normal: 1,
    low: 2,
};

const normalizeLimiterPriority = (priority = 'normal') => (
    Object.prototype.hasOwnProperty.call(LIMITER_PRIORITY, priority) ? priority : 'normal'
);

export const createAsyncLimiter = ({ maxConcurrent = 1, reservedSlotsForHighPriority = 0 } = {}) => {
    const safeMaxConcurrent = Math.max(1, Math.floor(Number(maxConcurrent) || 1));
    const safeReservedSlots = Math.max(
        0,
        Math.min(safeMaxConcurrent - 1, Math.floor(Number(reservedSlotsForHighPriority) || 0))
    );
    const queue = [];
    let active = 0;

    const insertQueuedItem = (item) => {
        const insertIndex = queue.findIndex(queued => queued.priorityRank > item.priorityRank);
        if (insertIndex === -1) {
            queue.push(item);
            return;
        }
        queue.splice(insertIndex, 0, item);
    };

    const drain = () => {
        while (active < safeMaxConcurrent && queue.length > 0) {
            const item = queue.shift();
            const { task, resolve, reject, signal, abortQueued } = item;
            const isLowPriority = item.priorityRank >= LIMITER_PRIORITY.low;
            if (
                isLowPriority &&
                safeReservedSlots > 0 &&
                active >= safeMaxConcurrent - safeReservedSlots
            ) {
                queue.unshift(item);
                break;
            }

            if (abortQueued) {
                signal?.removeEventListener?.('abort', abortQueued);
            }
            if (signal?.aborted) {
                reject(createAbortError());
                continue;
            }
            active += 1;
            Promise.resolve()
                .then(() => task({ signal }))
                .then(resolve, reject)
                .finally(() => {
                    active -= 1;
                    drain();
                });
        }
    };

    return {
        run(task, { signal, priority = 'normal', key = null } = {}) {
            if (typeof task !== 'function') {
                return Promise.reject(new Error('Limiter task must be a function'));
            }
            if (signal?.aborted) {
                return Promise.reject(createAbortError());
            }

            return new Promise((resolve, reject) => {
                const normalizedPriority = normalizeLimiterPriority(priority);
                const item = {
                    task,
                    resolve,
                    reject,
                    signal,
                    abortQueued: null,
                    priority: normalizedPriority,
                    priorityRank: LIMITER_PRIORITY[normalizedPriority],
                    key,
                };
                if (signal) {
                    item.abortQueued = () => {
                        const index = queue.indexOf(item);
                        if (index >= 0) {
                            queue.splice(index, 1);
                            reject(createAbortError());
                        }
                    };
                    signal.addEventListener('abort', item.abortQueued, { once: true });
                }
                insertQueuedItem(item);
                drain();
            });
        },
        promote(key, priority = 'high') {
            if (!key) return false;
            const index = queue.findIndex(item => item.key === key);
            if (index < 0) return false;

            const normalizedPriority = normalizeLimiterPriority(priority);
            const priorityRank = LIMITER_PRIORITY[normalizedPriority];
            const item = queue[index];
            if (item.priorityRank <= priorityRank) return false;

            queue.splice(index, 1);
            item.priority = normalizedPriority;
            item.priorityRank = priorityRank;
            insertQueuedItem(item);
            return true;
        },
        getStatus() {
            return {
                active,
                queued: queue.length,
                maxConcurrent: safeMaxConcurrent,
            };
        },
    };
};

export const createSingleFlightGate = (label = 'provider') => {
    let inFlight = false;

    return {
        isBusy() {
            return inFlight;
        },
        async run(task) {
            if (inFlight) {
                const error = new Error(`${label} probe already in flight`);
                error.code = 'PROBE_IN_FLIGHT';
                throw error;
            }

            inFlight = true;
            try {
                return await task();
            } finally {
                inFlight = false;
            }
        },
    };
};

const getIntegerEnv = (name, fallback) => {
    const parsed = Number.parseInt(process.env[name] || '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const getYtdlpResolveTimeoutMs = (value = process.env.YTDLP_RESOLVE_TIMEOUT_MS) => {
    const parsed = Number.parseInt(value || '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 60000;
};

export const getBooleanEnv = (value, fallback = false) => {
    if (value === undefined || value === null || value === '') return fallback;
    const normalized = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
    return fallback;
};

const androidResolverEnabled = getBooleanEnv(
    process.env.ENABLE_ANDROID_RESOLVER ?? process.env.ANDROID_RESOLVER_ENABLED,
    false
);

export const shouldAttemptAndroidResolver = ({ enabled, breakerOpen } = {}) => (
    Boolean(enabled) && !breakerOpen
);

export const getResolverEngineLabel = (androidEnabled) => (
    androidEnabled ? 'ANDROID (opt-in primary) + yt-dlp (fallback)' : 'yt-dlp'
);

const androidResolverBreaker = createProviderCircuitBreaker({
    threshold: getIntegerEnv('ANDROID_RESOLVER_FAILURE_THRESHOLD', 1),
    cooldownMs: getIntegerEnv('ANDROID_RESOLVER_COOLDOWN_MS', 30 * 60 * 1000),
});
const androidProbeGate = createSingleFlightGate('ANDROID');
const ytdlpResolveLimiter = createAsyncLimiter({
    maxConcurrent: getIntegerEnv('YTDLP_RESOLVE_CONCURRENCY', 2),
    reservedSlotsForHighPriority: getIntegerEnv('YTDLP_RESOLVE_RESERVED_HIGH_PRIORITY_SLOTS', 1),
});

/**
 * Evict specific entry from cache
 */
export const evictFromCache = (videoId, quality = 'medium', variant = 'default') => {
    const key = getStreamCacheKey(videoId, quality, variant);
    if (urlCache.has(key)) {
        urlCache.delete(key);
        logger.info(`[StreamUrlCache] Evicted ${key} from cache`);
        savePersistentCache(); // Persist removal
        return true;
    }
    return false;
};

/**
 * Get cached stream URL if valid
 */
export const getCachedUrl = (videoId, quality = 'medium', variant = 'default') => {
    const key = getStreamCacheKey(videoId, quality, variant);
    const entry = urlCache.get(key);

    if (isFreshCacheEntry(entry)) {
        return entry;
    }

    if (entry) {
        urlCache.delete(key);
        savePersistentCache();
    }

    return null;
};

const registerPendingResolution = (key, resolutionPromise) => {
    pendingResolutions.set(key, resolutionPromise);
    resolutionPromise.then(
        () => {
            if (pendingResolutions.get(key) === resolutionPromise) {
                pendingResolutions.delete(key);
            }
        },
        () => {
            if (pendingResolutions.get(key) === resolutionPromise) {
                pendingResolutions.delete(key);
            }
        }
    );
    return resolutionPromise;
};

/**
 * Internal: Resolve URL with Innertube (ANDROID client)
 */
const resolveWithInnertube = async (videoId, quality, cacheKey, startTime, clientType, { signal } = {}) => {
    throwIfAborted(signal);
    const yt = await getInnertube(clientType);
    throwIfAborted(signal);
    const info = await yt.getBasicInfo(videoId);
    throwIfAborted(signal);

    const stream = info.getStreamingInfo().get
        .filter((s) => s.mimeType.startsWith('audio'))
        .sort((a, b) => b.bitrate - a.bitrate)[0];

    if (!stream) {
        throw new Error(`No audio stream found for video ${videoId} with client ${clientType}`);
    }

    const result = {
        url: stream.url,
        duration: info.duration.seconds,
        quality: quality,
        expiry: Date.now() + URL_TTL_MS,
        resolvedAt: Date.now(),
        engine: clientType,
        headers: {
            'User-Agent': yt.session.context.client.userAgent || DEFAULT_ANDROID_UA,
            'Referer': 'https://www.youtube.com/',
            'Origin': 'https://www.youtube.com'
        }
    };

    urlCache.set(cacheKey, result);
    savePersistentCache();
    return { ...result, resolveTime: Date.now() - startTime };
};

/**
 * Internal: Resolve URL with yt-dlp as a fallback
 */
export const buildYtdlpResolveArgs = (videoId, { formatSelector = 'bestaudio/best' } = {}) => {
    const url = `https://www.youtube.com/watch?v=${videoId}`;

    return [
        "-f", formatSelector,
        "--get-url",
        "--no-playlist",
        "--force-ipv4",
        ...getYtDlpJsRuntimeArgs(),
        ...getYtDlpRemoteComponentsArgs(),
        ...getYtDlpExtractorArgs(),
        ...getCookieArgs(),
        url,
    ];
};

const resolveWithYtdlpFallback = async (
    videoId,
    quality,
    cacheKey,
    startTime,
    {
        formatSelector = 'bestaudio/best',
        engine = 'yt-dlp',
        signal,
    } = {}
) => {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(createAbortError());
            return;
        }

        const { ytDlpPath } = getToolPaths();
        if (!ytDlpPath) {
            return reject(new Error('yt-dlp not configured or found.'));
        }

        const ytDlpArgs = buildYtdlpResolveArgs(videoId, { formatSelector });

        const child = spawn(String(ytDlpPath), ytDlpArgs, {
            env: { ...process.env, YTDLP_NODE: process.execPath }
        });

        let stdout = "";
        let stderr = "";
        let settled = false;
        const cleanupAbortListener = () => {
            signal?.removeEventListener?.('abort', handleAbort);
        };
        const handleAbort = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            void terminateResolverProcessTree(child, 'SIGKILL');
            cleanupAbortListener();
            reject(createAbortError());
        };
        const OUTPUT_LIMIT = 1024 * 1024;
        const timeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            void terminateResolverProcessTree(child, 'SIGKILL');
            cleanupAbortListener();
            reject(createYtdlpResolveTimeoutError());
        }, getYtdlpResolveTimeoutMs());
        signal?.addEventListener?.('abort', handleAbort, { once: true });

        child.stdout.on("data", (data) => {
            stdout += data.toString();
            if (stdout.length > OUTPUT_LIMIT && !settled) {
                settled = true;
                clearTimeout(timeout);
                void terminateResolverProcessTree(child, 'SIGKILL');
                cleanupAbortListener();
                reject(new Error('yt-dlp stdout exceeded output limit'));
            }
        });
        child.stderr.on("data", (data) => {
            stderr += data.toString();
            if (stderr.length > OUTPUT_LIMIT && !settled) {
                settled = true;
                clearTimeout(timeout);
                void terminateResolverProcessTree(child, 'SIGKILL');
                cleanupAbortListener();
                reject(new Error('yt-dlp stderr exceeded output limit'));
            }
        });

        child.on("close", (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            cleanupAbortListener();

            if (code === 0) {
                const streamUrl = stdout.trim();
                if (streamUrl && streamUrl.startsWith('http')) {
                    // yt-dlp --get-url doesn't return duration or quality directly,
                    // so we'll use placeholders or try to fetch basic info if needed.
                    // For now, assume 'medium' quality and a default duration.
                    const result = {
                        url: streamUrl,
                        duration: 0, // Unknown, could fetch with another yt-dlp call or Innertube
                        quality: quality,
                        expiry: Date.now() + URL_TTL_MS,
                        resolvedAt: Date.now(),
                        engine,
                        headers: {
                            'User-Agent': DEFAULT_WEB_UA,
                            'Referer': 'https://www.youtube.com/',
                            'Origin': 'https://www.youtube.com'
                        }
                    };
                    urlCache.set(cacheKey, result);
                    savePersistentCache();
                    resolve({ ...result, resolveTime: Date.now() - startTime });
                } else {
                    reject(new Error('yt-dlp --get-url returned no valid URL'));
                }
            } else {
                reject(new Error(`yt-dlp failed with code ${code}: ${stderr}`));
            }
        });

        child.on("error", (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            cleanupAbortListener();
            reject(new Error(`yt-dlp failed to start: ${error.message}`));
        });
    });
};

/**
 * Internal: Resolve URL through the configured resolver path.
 */
const doResolve = async (videoId, quality, cacheKey, { signal, priority = 'normal' } = {}) => {
    const startTime = Date.now();
    throwIfAborted(signal);
    const androidBreakerOpen = androidResolverBreaker.isOpen();

    if (shouldAttemptAndroidResolver({ enabled: androidResolverEnabled, breakerOpen: androidBreakerOpen })) {
        try {
            // 1. ANDROID client via youtubei.js
            const result = await androidProbeGate.run(() =>
                resolveWithInnertube(videoId, quality, cacheKey, startTime, 'ANDROID', { signal })
            );
            throwIfAborted(signal);
            androidResolverBreaker.recordSuccess();
            logger.info(`[StreamUrlCache] Resolved via ANDROID in ${result.resolveTime}ms`);
            return result;
        } catch (androidErr) {
            if (androidErr.name === 'AbortError') {
                throw androidErr;
            }
            if (androidErr.code === 'PROBE_IN_FLIGHT') {
                logger.warn(`[StreamUrlCache] ANDROID probe already running for another request; using yt-dlp directly for ${videoId}`);
            } else {
                androidResolverBreaker.recordFailure();
                logger.warn(`[StreamUrlCache] ANDROID fallback for ${videoId}, trying yt-dlp. Reason: ${androidErr.message}`);
            }
        }
    } else if (androidResolverEnabled) {
        logger.warn(`[StreamUrlCache] ANDROID resolver circuit open for ${videoId}; using yt-dlp directly`);
    }

    try {
        // yt-dlp --get-url
        const result = await ytdlpResolveLimiter.run(
            () => resolveWithYtdlpFallback(videoId, quality, cacheKey, startTime, { signal }),
            { signal, priority, key: cacheKey }
        );
        logger.info(`[StreamUrlCache] Resolved via yt-dlp in ${result.resolveTime}ms`);
        return result;
    } catch (ytdlpErr) {
        if (ytdlpErr.name === 'AbortError') {
            throw ytdlpErr;
        }
        logger.error(`[StreamUrlCache] All resolution paths failed for ${videoId}`);
        throw createStreamResolutionFailureError(videoId, ytdlpErr);
    }
};

/**
 * Main resolution entry point
 */
export const resolveStreamUrl = async (videoId, quality = 'medium', { signal, priority = 'normal', forceRefresh = false } = {}) => {
    const key = getStreamCacheKey(videoId, quality);
    throwIfAborted(signal);

    // Check cache
    if (forceRefresh) {
        evictFromCache(videoId, quality);
    }

    const cachedEntry = forceRefresh ? null : getCachedUrl(videoId, quality);
    if (cachedEntry) {
        return {
            ...cachedEntry,
            cached: true,
            resolveTime: 0
        };
    }

    // Check if already resolving
    if (pendingResolutions.has(key)) {
        ytdlpResolveLimiter.promote(key, priority);
        return waitForPendingResolution(pendingResolutions.get(key), { signal });
    }

    const resolutionPromise = registerPendingResolution(
        key,
        doResolve(videoId, quality, key, { signal, priority })
    );
    return waitForPendingResolution(resolutionPromise, { signal });
};

export const resolveSeekableStreamUrl = async (videoId, quality = 'medium', { signal, priority = 'normal', forceRefresh = false } = {}) => {
    const variant = 'seekable';
    const key = getStreamCacheKey(videoId, quality, variant);

    if (signal?.aborted) {
        throw createAbortError();
    }

    if (forceRefresh) {
        evictFromCache(videoId, quality, variant);
    }

    const cachedEntry = forceRefresh ? null : getCachedUrl(videoId, quality, variant);
    if (cachedEntry) {
        return {
            ...cachedEntry,
            cached: true,
            resolveTime: 0
        };
    }

    if (pendingResolutions.has(key)) {
        ytdlpResolveLimiter.promote(key, priority);
        return waitForPendingResolution(pendingResolutions.get(key), { signal });
    }

    const startTime = Date.now();
    const resolutionPromise = registerPendingResolution(
        key,
        ytdlpResolveLimiter.run(
            () => resolveWithYtdlpFallback(videoId, quality, key, startTime, {
                formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
                engine: 'yt-dlp-seekable',
                signal,
            }),
            { signal, priority, key }
        )
    );

    try {
        const result = await waitForPendingResolution(resolutionPromise, { signal });
        logger.info(`[StreamUrlCache] Resolved seekable transcode URL via yt-dlp in ${result.resolveTime}ms`);
        return result;
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw error;
        }
        logger.error(`[StreamUrlCache] Seekable transcode URL resolution failed for ${videoId}`);
        throw error;
    }
};

export const normalizeStreamResourceVariant = (variant = STREAM_RESOURCE_VARIANTS.DEFAULT) => (
    variant === STREAM_RESOURCE_VARIANTS.SEEKABLE
        ? STREAM_RESOURCE_VARIANTS.SEEKABLE
        : STREAM_RESOURCE_VARIANTS.DEFAULT
);

const createStreamResourceResult = ({
    videoId,
    quality,
    variant,
    cacheKey,
    result,
}) => {
    const resolvedAt = Number(result?.resolvedAt) || Date.now();
    const resolveTimeMs = Number(result?.resolveTimeMs ?? result?.resolveTime ?? 0);

    return {
        videoId,
        quality,
        variant,
        url: result?.url || '',
        headers: result?.headers || {},
        cached: Boolean(result?.cached),
        engine: result?.engine || 'unknown',
        resolveTimeMs: Number.isFinite(resolveTimeMs) ? resolveTimeMs : 0,
        resolvedAt,
        expiresAt: getEffectiveCacheEntryExpiryMs(result),
        cacheKey,
        retryable: false,
    };
};

export const resolveStreamResource = async ({
    videoId,
    quality = 'medium',
    variant = STREAM_RESOURCE_VARIANTS.DEFAULT,
    signal,
    priority = 'normal',
    forceRefresh = false,
} = {}) => {
    if (!videoId) {
        throw new Error('videoId is required to resolve a stream resource');
    }

    const normalizedVariant = normalizeStreamResourceVariant(variant);
    const cacheKey = getStreamCacheKey(videoId, quality, normalizedVariant);
    const resolver = normalizedVariant === STREAM_RESOURCE_VARIANTS.SEEKABLE
        ? resolveSeekableStreamUrl
        : resolveStreamUrl;

    const result = await resolver(videoId, quality, { signal, priority, forceRefresh });

    return createStreamResourceResult({
        videoId,
        quality,
        variant: normalizedVariant,
        cacheKey,
        result,
    });
};

export const evictStreamResource = ({ videoId, quality = 'medium', variant = STREAM_RESOURCE_VARIANTS.DEFAULT } = {}) => {
    if (!videoId) return false;
    return evictFromCache(videoId, quality, normalizeStreamResourceVariant(variant));
};

export const prewarmStreamResource = ({
    videoId,
    quality = 'medium',
    variant = STREAM_RESOURCE_VARIANTS.DEFAULT,
    signal,
    priority = 'low',
} = {}) => (
    resolveStreamResource({ videoId, quality, variant, signal, priority })
);

export const mapResolverError = (error) => {
    if (error?.code !== 'STREAM_URL_RESOLUTION_FAILED') return null;

    const timeout = error?.cause?.code === 'YTDLP_RESOLVE_TIMEOUT' ||
        /timed out while resolving stream URL/i.test(error?.cause?.message || '');

    if (timeout) {
        return {
            status: 504,
            error: 'Stream URL resolution timed out',
            details: error?.cause?.message || error.message,
            retryable: true,
        };
    }

    return {
        status: 502,
        error: 'Stream URL resolution failed',
        details: error?.cause?.message || error.message,
        retryable: false,
    };
};

export const resolveStreamBatch = async (
    requestedIds = [],
    quality = 'high',
    {
        resolveStreamResourceImpl = resolveStreamResource,
        mapError = (error) => ({ details: error.message }),
        signal,
        variant = STREAM_RESOURCE_VARIANTS.DEFAULT,
        priority = 'low',
    } = {}
) => {
    const results = [];
    let cachedCount = 0;

    for (const videoId of requestedIds) {
        throwIfAborted(signal);

        try {
            const result = await resolveStreamResourceImpl({
                videoId,
                quality,
                variant,
                priority,
                signal,
            });
            if (result.cached) cachedCount += 1;
            results.push(result);
        } catch (error) {
            if (signal?.aborted || isResolverAbortError(error)) {
                throw error;
            }

            results.push({
                success: false,
                videoId,
                error: 'Failed to resolve stream URL',
                ...mapError(error),
            });
        }
    }

    return { results, cachedCount };
};

/**
 * Clear the cache
 */
export const clearCache = () => {
    urlCache.clear();
    logger.info('[StreamUrlCache] Cache cleared');
};

/**
 * Get cache statistics
 */
export const getCacheStats = () => {
    const pruned = pruneExpiredCacheEntries();
    if (pruned > 0) {
        savePersistentCache();
    }

    const entries = Array.from(urlCache.values());
    const byEngine = {
        ANDROID: entries.filter(e => e.engine === 'ANDROID').length,
        'yt-dlp': entries.filter(e => e.engine === 'yt-dlp').length,
        'yt-dlp-seekable': entries.filter(e => e.engine === 'yt-dlp-seekable').length,
    };

    return {
        cacheSize: urlCache.size,
        pendingResolutions: pendingResolutions.size,
        engine: getResolverEngineLabel(androidResolverEnabled),
        byEngine,
        androidResolver: androidResolverBreaker.getStatus(),
        androidResolverEnabled,
        androidProbe: {
            inFlight: androidProbeGate.isBusy(),
        },
        ytdlpResolver: ytdlpResolveLimiter.getStatus(),
        vmEvalAvailable: typeof Platform.shim.eval === 'function',
    };
};

/**
 * Extract YouTube video ID from URL
 */
export const extractVideoId = (url) => {
    if (!url) return null;
    const match = url.match(/(?:v=|\/|be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
};

/**
 * Prewarm a specific video URL
 */
export const prewarmUrl = async (videoId, quality = 'medium') => {
    return prewarmStreamResource({ videoId, quality });
};

/**
 * Get health status of resolution engines
 */
export const getEngineHealth = async () => {
    const health = {
        ANDROID: { available: false, status: 'unknown' },
        'yt-dlp': { available: false, status: 'unknown' },
    };

    if (!androidResolverEnabled) {
        health.ANDROID = {
            available: false,
            status: 'disabled',
            circuit: androidResolverBreaker.getStatus(),
        };
    } else {
        try {
            const yt = await getInnertube('ANDROID');
            health.ANDROID = {
                available: !!yt,
                status: androidResolverBreaker.isOpen() ? 'circuit-open' : 'ready',
                circuit: androidResolverBreaker.getStatus(),
            };
        } catch (e) {
            health.ANDROID.status = 'error: ' + e.message;
            health.ANDROID.circuit = androidResolverBreaker.getStatus();
        }
    }

    // Check yt-dlp
    try {
        const { ytDlpPath } = getToolPaths();
        health['yt-dlp'] = {
            available: !!ytDlpPath,
            status: ytDlpPath ? 'ready' : 'not configured',
            path: ytDlpPath,
        };
    } catch (e) {
        health['yt-dlp'].status = 'error: ' + e.message;
    }

    return health;
};

export const getResolverDiagnostics = async ({ includeHealth = false } = {}) => {
    const cache = getCacheStats();
    const diagnostics = {
        provider: cache.engine,
        variants: Object.values(STREAM_RESOURCE_VARIANTS),
        cache,
        timestamp: new Date().toISOString(),
    };

    if (includeHealth) {
        diagnostics.engines = await getEngineHealth();
    }

    return diagnostics;
};
