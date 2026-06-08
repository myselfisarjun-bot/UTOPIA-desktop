import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { validateVideoUrl, validateQuality } from '../utils/validation.js';
import { getToolPaths, getCookiePath, getCookieArgs, getYtDlpJsRuntimeArgs, getYtDlpRemoteComponentsArgs, getYtDlpExtractorArgs } from '../utils/tools.js';
import { resolveStreamUrl, resolveSeekableStreamUrl, extractVideoId, evictFromCache } from '../utils/streamUrlCache.js';
// Cookies removed - not needed for standard content
import logger from '../utils/logger.js';
import { recordPlaybackLatency, recordError, startOperation, endOperation } from '../utils/performanceMetrics.js';
import { pipeline } from 'stream';
import https from 'https';
import http from 'http';
import { URL } from 'url';

const cacheDir = path.resolve("./cache");
if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir);


// Track active processes for cleanup
const activeProcesses = new Set();

// Performance logging flag
const PERF_LOG = process.env.PERF_LOG === '1';
const EXPECTED_STREAM_ERRORS = new Set(['EPIPE', 'EOF', 'ERR_STREAM_PREMATURE_CLOSE']);

const isExpectedStreamError = (error) => EXPECTED_STREAM_ERRORS.has(error?.code);

export const shouldUseLegacyYtDlpStream = (env = process.env) => (
    env?.FORCE_LEGACY_YTDLP_STREAM === '1'
);

export const shouldForceStreamUrlRefresh = (query = {}) => {
    const refresh = String(query.refresh || '').trim().toLowerCase();
    return Boolean(query.t) || refresh === '1' || refresh === 'true' || refresh === 'yes';
};

export const isClientDisconnected = (req = {}, res = {}) => Boolean(
    req?.aborted ||
    req?.destroyed ||
    res?.destroyed ||
    res?.writableEnded ||
    res?.closed
);

const abandonIfClientDisconnected = (req, res, requestId, context, cleanup = () => {}) => {
    if (!isClientDisconnected(req, res)) return false;

    try {
        cleanup();
    } catch (error) {
        logger.warn(`[${requestId}] Cleanup failed after client disconnect before ${context}: ${error.message}`);
    }

    logger.info(`[${requestId}] Client disconnected before ${context}; skipping remaining stream work`);
    endOperation('pendingStreams');
    return true;
};

const createClientAbortSignal = (req, res) => {
    const controller = new AbortController();
    const abort = () => {
        if (!controller.signal.aborted) {
            controller.abort();
        }
    };

    if (isClientDisconnected(req, res)) {
        abort();
    } else {
        req?.once?.('aborted', abort);
        res?.once?.('close', abort);
        res?.once?.('finish', abort);
    }

    return controller.signal;
};

export const terminateProcessTree = (proc, signal = 'SIGTERM') => {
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

const getHeader = (headers, name) => {
    if (!headers) return undefined;
    return headers[name] || headers[name.toLowerCase()] || headers[name.toUpperCase()];
};

const isStreamResolutionTimeout = (error) => (
    error?.cause?.code === 'YTDLP_RESOLVE_TIMEOUT' ||
    /timed out while resolving stream URL/i.test(error?.cause?.message || '')
);

export const buildStreamPathFailureResponse = (error) => {
    if (error?.code !== 'STREAM_URL_RESOLUTION_FAILED') return null;

    const retryable = isStreamResolutionTimeout(error);
    if (retryable) {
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

export const shouldUseLegacyFallbackAfterStreamPathFailure = (error) => (
    buildStreamPathFailureResponse(error) === null
);

const normalizeContentType = (contentType) => (
    (contentType || '').split(';')[0].trim().toLowerCase()
);

const sanitizeFfmpegHeaderValue = (value) => (
    String(value).replace(/[\r\n]+/g, ' ').trim()
);

const buildFfmpegHeaderBlock = (headers = {}) => {
    const lines = Object.entries(headers)
        .filter(([name, value]) => name && value !== undefined && value !== null && String(value).trim() !== '')
        .map(([name, value]) => `${name}: ${sanitizeFfmpegHeaderValue(value)}`);

    return lines.length > 0 ? `${lines.join('\r\n')}\r\n` : '';
};

const appendMp3OutputArgs = (args, { normalize, quality }) => {
    args.push(
        "-f", "mp3",
        "-acodec", "libmp3lame",
        "-b:a", quality === 'low' ? "96k" : "128k",
        "-map_metadata", "-1",
    );

    if (normalize) {
        args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    }

    args.push("-");
    return args;
};

export const buildSeekableFfmpegArgs = ({ streamUrl, headers = {}, seekSeconds = 0, normalize = false, quality = 'medium' }) => {
    const args = [
        "-hide_banner", "-loglevel", "error", "-nostats",
        "-reconnect", "1",
        "-reconnect_streamed", "1",
        "-reconnect_delay_max", "2",
        "-seekable", "1",
    ];

    if (seekSeconds > 0) {
        args.push("-ss", seekSeconds.toString());
    }

    const headerBlock = buildFfmpegHeaderBlock(headers);
    if (headerBlock) {
        args.push("-headers", headerBlock);
    }

    args.push(
        "-probesize", "32k",
        "-analyzeduration", "0",
        "-i", streamUrl,
    );

    return appendMp3OutputArgs(args, { normalize, quality });
};

const buildPipeFfmpegArgs = ({ seekSeconds = 0, normalize = false, quality = 'medium' }) => {
    const args = [
        "-hide_banner", "-loglevel", "error", "-nostats",
    ];

    if (seekSeconds > 0) {
        args.push("-ss", seekSeconds.toString());
    }

    args.push(
        "-probesize", "32k",
        "-analyzeduration", "0",
        "-i", "pipe:0",
    );

    return appendMp3OutputArgs(args, { normalize, quality });
};

const applyTranscodeResponseHeaders = (res, { urlCached, mode }) => {
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Stream-Url-Cached", urlCached ? "true" : "false");
    res.setHeader("X-Stream-Mode", mode);
};

const getSeekableFfmpegStartupTimeoutMs = () => {
    const parsed = Number.parseInt(process.env.SEEKABLE_FFMPEG_STARTUP_TIMEOUT_MS || '8000', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8000;
};

export const getSeekablePrewarmDelayMs = () => {
    const parsed = Number.parseInt(process.env.SEEKABLE_PREWARM_DELAY_MS || '2000', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 2000;
};

export const getLegacyStreamStartupTimeoutMs = (value = process.env.LEGACY_STREAM_STARTUP_TIMEOUT_MS) => {
    const parsed = Number.parseInt(value || '12000', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 12000;
};

const waitForPrewarmDelay = (delayMs, signal) => {
    if (signal?.aborted) return Promise.resolve(false);
    if (!delayMs || delayMs <= 0) return Promise.resolve(true);

    return new Promise((resolve) => {
        let timer = null;
        let settled = false;
        const cleanup = () => {
            signal?.removeEventListener?.('abort', handleAbort);
            if (timer) clearTimeout(timer);
        };
        const settle = (shouldContinue) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(shouldContinue);
        };
        const handleAbort = () => {
            settle(false);
        };
        timer = setTimeout(() => settle(true), delayMs);

        signal?.addEventListener?.('abort', handleAbort, { once: true });
        if (signal?.aborted) handleAbort();
    });
};

export const scheduleSeekablePrewarm = ({
    videoId,
    quality,
    signal,
    delayMs = getSeekablePrewarmDelayMs(),
    resolveSeekableStreamUrlImpl = resolveSeekableStreamUrl,
    loggerImpl = logger,
} = {}) => {
    if (!videoId) return Promise.resolve(null);
    if (signal?.aborted) return Promise.resolve(null);

    return Promise.resolve()
        .then(() => waitForPrewarmDelay(delayMs, signal))
        .then((shouldContinue) => {
            if (!shouldContinue || signal?.aborted) return null;
            return resolveSeekableStreamUrlImpl(videoId, quality, { signal, priority: 'low' });
        })
        .catch((error) => {
            if (error?.name === 'AbortError') return null;
            loggerImpl.warn(`[AudioController] Seekable prewarm failed for ${videoId}:${quality}: ${error.message}`);
            return null;
        });
};

const streamSeekableDirectFfmpeg = ({
    req,
    ffmpegPath,
    streamUrl,
    headers,
    seekSeconds,
    normalize,
    quality,
    res,
    requestId,
    perfStart,
    videoId,
    urlCached,
}) => new Promise((resolve) => {
    if (isClientDisconnected(req, res)) {
        endOperation('pendingStreams');
        resolve(true);
        return;
    }

    const directUrlFf = spawn(ffmpegPath, buildSeekableFfmpegArgs({
        streamUrl,
        headers,
        seekSeconds,
        normalize,
        quality,
    }));
    activeProcesses.add(directUrlFf);

    let responseStarted = false;
    let settled = false;
    let operationEnded = false;
    let stderrOutput = '';
    let clientCloseHandled = false;

    const markOperationEnd = () => {
        if (operationEnded) return;
        operationEnded = true;
        endOperation('pendingStreams');
    };

    const settle = (handled) => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimeout);
        if (!handled) {
            req?.off?.('aborted', handleClientClose);
            res.off('close', handleClientClose);
            res.off('finish', handleClientClose);
        }
        resolve(handled);
    };

    const handleClientClose = () => {
        if (clientCloseHandled) return;
        clientCloseHandled = true;
        void terminateProcessTree(directUrlFf, 'SIGTERM');
        activeProcesses.delete(directUrlFf);
        if (!responseStarted) {
            markOperationEnd();
            settle(true);
        }
    };

    const startupTimeout = setTimeout(() => {
        if (responseStarted || settled) return;
        logger.warn(`[${requestId}] Seekable direct FFmpeg did not produce audio within ${getSeekableFfmpegStartupTimeoutMs()}ms`);
        void terminateProcessTree(directUrlFf, 'SIGKILL');
        settle(false);
    }, getSeekableFfmpegStartupTimeoutMs());

    req?.once?.('aborted', handleClientClose);
    res.once('close', handleClientClose);
    res.once('finish', handleClientClose);

    directUrlFf.stdout.once('data', (chunk) => {
        if (res.destroyed || res.writableEnded) {
            void terminateProcessTree(directUrlFf, 'SIGTERM');
            markOperationEnd();
            settle(true);
            return;
        }

        responseStarted = true;
        applyTranscodeResponseHeaders(res, { urlCached, mode: 'direct-url' });

        const firstByteMs = Date.now() - perfStart;
        if (PERF_LOG) {
            logger.info(`[PERF][${requestId}] DIRECT_URL_FIRST_BYTE first_byte_ms=${firstByteMs}`);
        }
        recordPlaybackLatency(videoId, 'first_byte', firstByteMs);

        res.write(chunk);
        directUrlFf.stdout.pipe(res);
        settle(true);
    });

    directUrlFf.stdout.on('error', (error) => {
        if (!isExpectedStreamError(error)) {
            logger.warn(`[${requestId}] Seekable direct FFmpeg stdout error: ${error.message}`);
        }
    });

    directUrlFf.stderr.on('data', (data) => {
        const msg = data.toString();
        stderrOutput += msg;
        if (msg.includes('403') || msg.includes('Server returned')) {
            logger.warn(`[${requestId}] Seekable direct FFmpeg auth failure, evicting cache`);
            evictFromCache(videoId, quality, 'seekable');
        }
    });

    directUrlFf.on('error', (error) => {
        activeProcesses.delete(directUrlFf);
        if (!responseStarted) {
            logger.warn(`[${requestId}] Seekable direct FFmpeg failed to start: ${error.message}`);
            settle(false);
            return;
        }
        logger.error(`[${requestId}] Seekable direct FFmpeg process error: ${error.message}`);
        markOperationEnd();
    });

    directUrlFf.on('close', (code) => {
        activeProcesses.delete(directUrlFf);
        clearTimeout(startupTimeout);
        if (PERF_LOG) {
            logger.info(`[PERF][${requestId}] DIRECT_URL_STREAM_CLOSE duration_ms=${Date.now() - perfStart} code=${code}`);
        }

        if (!responseStarted) {
            if (code !== 0) {
                logger.warn(`[${requestId}] Seekable direct FFmpeg exited before audio, code=${code}: ${stderrOutput.trim()}`);
            }
            settle(false);
            return;
        }

        markOperationEnd();
    });
});

export const buildPassthroughResponseMetadata = ({ status, headers = {}, urlCached = false }) => {
    const contentType = normalizeContentType(getHeader(headers, 'content-type'));
    const contentLength = getHeader(headers, 'content-length');
    const contentRange = getHeader(headers, 'content-range');
    const acceptRanges = getHeader(headers, 'accept-ranges') || 'bytes';
    const statusCode = status === 206 && contentRange ? 206 : 200;
    const responseHeaders = {
        'Content-Type': contentType,
        'Accept-Ranges': acceptRanges,
        'X-Stream-Strategy': 'passthrough',
        'X-Stream-Url-Cached': urlCached ? 'true' : 'false',
        'Cache-Control': 'no-cache',
    };

    if (contentLength) responseHeaders['Content-Length'] = String(contentLength);
    if (statusCode === 206) responseHeaders['Content-Range'] = String(contentRange);

    return { statusCode, headers: responseHeaders };
};

export const buildRangeNotSatisfiableResponseMetadata = ({ headers = {}, urlCached = false }) => {
    const contentRange = getHeader(headers, 'content-range');
    const acceptRanges = getHeader(headers, 'accept-ranges') || 'bytes';
    const responseHeaders = {
        'Accept-Ranges': acceptRanges,
        'X-Stream-Strategy': 'passthrough',
        'X-Stream-Url-Cached': urlCached ? 'true' : 'false',
        'Cache-Control': 'no-cache',
    };

    if (contentRange) responseHeaders['Content-Range'] = String(contentRange);

    return { statusCode: 416, headers: responseHeaders };
};

const applyPassthroughResponseMetadata = (res, metadata) => {
    res.status(metadata.statusCode);
    for (const [name, value] of Object.entries(metadata.headers)) {
        if (value) res.setHeader(name, value);
    }
};

export const cleanupAudioProcesses = async () => {
    logger.info('Cleaning up active audio processes...');
    const processes = Array.from(activeProcesses);
    activeProcesses.clear();
    await Promise.allSettled(processes.map(proc => terminateProcessTree(proc, 'SIGTERM')));
};


export const streamAudio = async (req, res) => {
    const requestId = Date.now().toString();
    const perfStart = Date.now();
    const forceLegacyYtDlpStream = shouldUseLegacyYtDlpStream();

    // Validate inputs
    let videoUrl, quality, normalize;
    let seekSeconds = 0;
    try {
        if (!req.query.url) return res.status(400).json({ error: "Missing url parameter" });
        videoUrl = validateVideoUrl(req.query.url);
        quality = validateQuality(req.query.quality, { strict: true });
        normalize = req.query.normalize === 'true';

        // Parse optional seek parameter (in seconds) for time-based seeking
        if (req.query.seek) {
            seekSeconds = parseFloat(req.query.seek);
            if (isNaN(seekSeconds) || seekSeconds < 0) {
                seekSeconds = 0;
            }
            // Cap seek to reasonable maximum (24 hours)
            seekSeconds = Math.min(seekSeconds, 86400);
        }
    } catch (validationError) {
        return res.status(400).json({ error: "Invalid input", details: validationError.message });
    }

    logger.info(`[${requestId}] Audio request for: ${videoUrl}${seekSeconds > 0 ? ` (seek: ${seekSeconds}s)` : ''}`);
    startOperation('pendingStreams');
    const clientAbortSignal = createClientAbortSignal(req, res);
    const videoId = extractVideoId(videoUrl) || videoUrl;

    if (forceLegacyYtDlpStream) {
        logger.warn(`[${requestId}] FORCE_LEGACY_YTDLP_STREAM=1 - using yt-dlp fallback`);
        await legacyStreamWithYtDlp(req, res, videoUrl, quality, requestId, perfStart);
        return;
    }


    // 2. OPTIMIZED STREAM PATH: Resolve URL first, then stream via ffmpeg
    logger.info(`[${requestId}] STREAM MISS - Resolving stream URL...`);

    const { ffmpegPath } = getToolPaths();

    if (!fs.existsSync(ffmpegPath)) {
        logger.error(`[${requestId}] ffmpeg not found: ${ffmpegPath}`);
        return res.status(500).json({ error: "Streaming tools not available" });
    }

    try {
        // Resolve stream URL (uses cache if available, bypasses full yt-dlp)
        const resolveStart = Date.now();
        let streamUrl, urlCached, resolveTime;

        // Seek transcodes use a seekable MP4/M4A URL; normal playback keeps the browser-native default.
        const forceRefresh = shouldForceStreamUrlRefresh(req.query);
        const result = seekSeconds > 0
            ? await resolveSeekableStreamUrl(videoId, quality, { signal: clientAbortSignal, priority: 'high', forceRefresh })
            : await resolveStreamUrl(videoId, quality, { signal: clientAbortSignal, priority: 'high', forceRefresh });

        // NOTE: yt-dlp now uses --get-url which returns valid direct URLs.
        // No need to fall back to legacy pipe path - use the URL directly like other engines.

        streamUrl = result.url;
        urlCached = result.cached;
        resolveTime = result.resolveTime;
        const cacheVariant = seekSeconds > 0 ? 'seekable' : 'default';

        // Validate the stream URL before passing to ffmpeg
        if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) {
            logger.error(`[${requestId}] Invalid stream URL resolved`, {
                streamUrl: String(streamUrl).substring(0, 100),
                cached: urlCached,
                engine: result.engine
            });
            return res.status(500).json({
                error: 'Stream URL resolution failed',
                details: 'Could not resolve a valid stream URL for this video'
            });
        }

        // REMOVED: Unreliable Content-Length estimation causing browser aborts


        /* // Temporarily disabled cache verification
        if (urlCached) {
            try {
                const checkResponse = await fetch(streamUrl, {
                    method: 'GET',
                    headers: { 'Range': 'bytes=0-1' }
                });

                if (checkResponse.status === 403) {
                    logger.warn(`[${requestId}] Cached URL returned 403 (IP Mismatch?). Evicting and re-resolving...`);
                    evictFromCache(videoId, quality);
                    const retryStart = Date.now();
                    const freshResult = await resolveStreamUrl(videoId, quality, { signal: clientAbortSignal, priority: 'high' });
                    streamUrl = freshResult.url;
                    urlCached = false;
                    resolveTime = Date.now() - retryStart;
                    logger.info(`[${requestId}] Re-resolution successful in ${resolveTime}ms`);
                }
            } catch (verifyError) {
                logger.warn(`[${requestId}] Cache verification failed (proceeding anyway): ${verifyError.message}`);
            }
        }
        */

        if (PERF_LOG) {
            logger.info(`[PERF][${requestId}] URL_RESOLVED resolve_ms=${Date.now() - resolveStart} cached=${urlCached}`);
        }
        recordPlaybackLatency(videoId, 'url_resolve', Date.now() - resolveStart);

        logger.info(`[${requestId}] Stream URL resolved`, {
            cached: urlCached,
            resolveTime: resolveTime || 'cached',
            streamUrlPrefix: streamUrl.substring(0, 50) + '...'
        });

        // === SMART PASSTHROUGH ===
        // Bypass FFmpeg transcoding for browser-native audio formats (AAC/Opus)
        // Only when no normalize or seek is needed (those require FFmpeg processing)
        // Falls through to FFmpeg path on ANY failure for maximum stability
        const PASSTHROUGH_TYPES = new Set(['audio/mp4', 'audio/webm', 'audio/ogg', 'audio/aac', 'audio/mpeg']);

        if (!normalize && seekSeconds === 0) {
            try {
                const { default: axios } = await import('axios');

                const passHeaders = { ...(result.headers || {}) };
                if (req.headers?.range) passHeaders['Range'] = req.headers.range;
                if (!passHeaders['Range']) passHeaders['Range'] = 'bytes=0-';

                const upStream = await axios({
                    method: 'get',
                    url: streamUrl,
                    headers: passHeaders,
                    responseType: 'stream',
                    timeout: 8000, // 8s timeout — fall through to FFmpeg on slow upstream
                    maxRedirects: 5,
                    validateStatus: (status) => (status >= 200 && status < 400) || status === 416
                });

                if (abandonIfClientDisconnected(req, res, requestId, 'passthrough response', () => upStream.data?.destroy?.())) {
                    return;
                }

                if (upStream.status === 416) {
                    const metadata = buildRangeNotSatisfiableResponseMetadata({
                        headers: upStream.headers,
                        urlCached,
                    });
                    logger.warn(`[${requestId}] Passthrough range not satisfiable; forwarding 416 instead of falling back to full stream`);
                    try {
                        upStream.data?.destroy?.();
                    } catch (e) {
                        logger.warn(`[${requestId}] Failed to destroy unsatisfiable passthrough stream: ${e.message}`);
                    }
                    applyPassthroughResponseMetadata(res, metadata);
                    res.end();
                    endOperation('pendingStreams');
                    return;
                }

                const contentType = normalizeContentType(upStream.headers['content-type']);

                // Only pass through browser-native audio formats
                if (PASSTHROUGH_TYPES.has(contentType)) {
                    const metadata = buildPassthroughResponseMetadata({
                        status: upStream.status,
                        headers: upStream.headers,
                        urlCached,
                    });
                    logger.info(`[${requestId}] ⚡ PASSTHROUGH: ${contentType}, ${metadata.headers['Content-Length'] || '?'} bytes`);

                    applyPassthroughResponseMetadata(res, metadata);

                    const firstByteMs = Date.now() - perfStart;
                    if (PERF_LOG) {
                        logger.info(`[PERF][${requestId}] PASSTHROUGH_FIRST_BYTE first_byte_ms=${firstByteMs}`);
                    }
                    recordPlaybackLatency(videoId, 'first_byte', firstByteMs);
                    void scheduleSeekablePrewarm({ videoId, quality, signal: clientAbortSignal });

                    pipeline(upStream.data, res, (err) => {
                        if (err && err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
                            logger.error(`[${requestId}] Passthrough pipeline error: ${err.message}`);
                        }
                    });

                    // Clean up upstream on client disconnect
                    res.on('close', () => {
                        try {
                            upStream.data?.destroy?.();
                        } catch (e) {
                            logger.warn(`[${requestId}] Failed to destroy passthrough stream: ${e.message}`);
                        }
                    });

                    endOperation('pendingStreams');
                    return; // Success — skip FFmpeg entirely
                } else {
                    // Non-browser-native format — destroy stream and fall through to FFmpeg
                    logger.info(`[${requestId}] Passthrough skipped: unsupported type (${contentType}), using FFmpeg`);
                    try {
                        upStream.data?.destroy?.();
                    } catch (e) {
                        logger.warn(`[${requestId}] Failed to destroy unsupported passthrough stream: ${e.message}`);
                    }
                }
            } catch (passError) {
                // Any failure (timeout, 4xx, network) — silently fall through to FFmpeg
                logger.info(`[${requestId}] Passthrough failed (${passError.message}), falling back to FFmpeg`);
            }
        }

        // === FFMPEG TRANSCODING PATH (fallback / normalize / seek) ===
        logger.info(`[${requestId}] Spawning ffmpeg with URL length: ${streamUrl.length}${seekSeconds > 0 ? `, seeking to ${seekSeconds}s` : ''}${normalize ? ' (Normalized)' : ''}`);
        logger.info(`[${requestId}] FFmpeg headers: ${JSON.stringify(result.headers || 'NONE')}, Engine: ${result.engine}`);

        const axiosHeaders = result.headers || {};

        if (seekSeconds > 0) {
            logger.info(`[${requestId}] Trying seekable direct FFmpeg URL input`);
            const directUrlHandled = await streamSeekableDirectFfmpeg({
                req,
                ffmpegPath,
                streamUrl,
                headers: axiosHeaders,
                seekSeconds,
                normalize,
                quality,
                res,
                requestId,
                perfStart,
                videoId,
                urlCached,
            });

            if (directUrlHandled) {
                return;
            }

            if (res.headersSent || res.destroyed || res.writableEnded) {
                return;
            }

            logger.warn(`[${requestId}] Seekable direct FFmpeg startup failed before audio; falling back to axios-pipe-to-FFmpeg`);
        }

        // Pipe stream via axios to FFmpeg (faster than FFmpeg's HTTP client and handles redirects)
        logger.info(`[${requestId}] Using axios-pipe-to-FFmpeg`);

        const { default: axios } = await import('axios');

        let axiosStream;
        try {
            axiosStream = await axios({
                method: 'get',
                url: streamUrl,
                headers: { ...axiosHeaders, 'Range': 'bytes=0-' },
                responseType: 'stream',
                timeout: 15000,
                maxRedirects: 5,
                validateStatus: (status) => status < 500
            });

            if (axiosStream.status === 401 || axiosStream.status === 403) {
                logger.warn(`[${requestId}] Stream URL returned ${axiosStream.status}, evicting cache`);
                axiosStream.data?.destroy?.();
                evictFromCache(videoId, quality, cacheVariant);
                if (abandonIfClientDisconnected(req, res, requestId, 'legacy fallback after direct stream auth failure')) {
                    return;
                }
                return await legacyStreamWithYtDlp(req, res, videoUrl, quality, requestId, perfStart);
            }
        } catch (axErr) {
            logger.warn(`[${requestId}] Axios stream failed: ${axErr.message}, falling back to yt-dlp`);
            evictFromCache(videoId, quality, cacheVariant);
            if (abandonIfClientDisconnected(req, res, requestId, 'legacy fallback after axios stream failure')) {
                return;
            }
            return await legacyStreamWithYtDlp(req, res, videoUrl, quality, requestId, perfStart);
        }

        if (abandonIfClientDisconnected(req, res, requestId, 'direct-pipe FFmpeg spawn', () => axiosStream.data?.destroy?.())) {
            return;
        }

        const directFf = spawn(ffmpegPath, buildPipeFfmpegArgs({ seekSeconds, normalize, quality }));
        activeProcesses.add(directFf);

        // Pipe axios stream to FFmpeg stdin
        axiosStream.data.pipe(directFf.stdin);

        applyTranscodeResponseHeaders(res, { urlCached, mode: 'direct-pipe' });

        let directFirstByte = false;
        let directPipeCleanupStarted = false;
        const removeDirectPipeCleanupListeners = () => {
            req.off?.('aborted', cleanupDirectPipe);
            res.off('close', cleanupDirectPipe);
            res.off('finish', cleanupDirectPipe);
        };
        const cleanupDirectPipe = () => {
            if (directPipeCleanupStarted) return;
            directPipeCleanupStarted = true;
            removeDirectPipeCleanupListeners();
            void terminateProcessTree(directFf, 'SIGTERM');
            activeProcesses.delete(directFf);
            try {
                axiosStream.data?.destroy?.();
            } catch (e) {
                logger.warn(`[${requestId}] Failed to destroy direct stream response: ${e.message}`);
            }
        };

        axiosStream.data.on('error', (err) => {
            logger.error(`[${requestId}] Axios stream error: ${err.message}`);
            cleanupDirectPipe();
        });

        directFf.stdout.on('data', (chunk) => {
            if (!directFirstByte) {
                const firstByteMs = Date.now() - perfStart;
                if (PERF_LOG) {
                    logger.info(`[PERF][${requestId}] DIRECT_FIRST_BYTE first_byte_ms=${firstByteMs}`);
                }
                recordPlaybackLatency(videoId, 'first_byte', firstByteMs);
                if (seekSeconds === 0) {
                    void scheduleSeekablePrewarm({ videoId, quality, signal: clientAbortSignal });
                }
                directFirstByte = true;
            }
        });

        pipeline(directFf.stdout, res, (err) => {
            if (err && err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
                logger.error(`[${requestId}] Direct pipeline error: ${err.message}`);
            }
            if (err) {
                cleanupDirectPipe();
            }
        });

        directFf.stderr.on('data', (data) => {
            const msg = data.toString();
            if (msg.includes('403') || msg.includes('Server returned')) {
                logger.warn(`[${requestId}] Direct FFmpeg auth failure, evicting cache`);
                evictFromCache(videoId, quality, cacheVariant);
            }
        });

        directFf.on('close', (code) => {
            removeDirectPipeCleanupListeners();
            activeProcesses.delete(directFf);
            endOperation('pendingStreams');
            if (PERF_LOG) {
                logger.info(`[PERF][${requestId}] DIRECT_STREAM_CLOSE duration_ms=${Date.now() - perfStart} code=${code}`);
            }
        });

        req.once('aborted', cleanupDirectPipe);
        res.once('close', cleanupDirectPipe);
        res.once('finish', cleanupDirectPipe);

        // Clean up axios stream on client disconnect handled above.
    } catch (error) {
        if (error?.name === 'AbortError') {
            logger.info(`[${requestId}] Stream path aborted after client disconnect`);
            endOperation('pendingStreams');
            return;
        }

        logger.error(`[${requestId}] Stream path failed: ${error.message}`);
        recordError('stream_path_failure', error.message, '/api/youtube/mp3');

        const failureResponse = buildStreamPathFailureResponse(error);
        if (failureResponse) {
            endOperation('pendingStreams');
            if (!res.headersSent) {
                return res.status(failureResponse.status).json({
                    error: failureResponse.error,
                    details: failureResponse.details,
                    retryable: failureResponse.retryable,
                });
            }
            res.destroy();
            return;
        }

        // Final fallback to legacy if even the centralized resolver fails (should be rare now)
        if (abandonIfClientDisconnected(req, res, requestId, 'legacy fallback after stream path failure')) {
            return;
        }
        if (shouldUseLegacyFallbackAfterStreamPathFailure(error)) {
            await legacyStreamWithYtDlp(req, res, videoUrl, quality, requestId, perfStart);
        }
    }
};

/**
 * Legacy streaming path using yt-dlp (fallback when URL resolution fails)
 */
const legacyStreamWithYtDlp = async (req, res, videoUrl, quality, requestId, perfStart) => {
    if (abandonIfClientDisconnected(req, res, requestId, 'legacy fallback start')) {
        return;
    }

    const { ytDlpPath, ffmpegPath } = getToolPaths();
    const cookiePath = getCookiePath();

    if (!fs.existsSync(ytDlpPath) || !fs.existsSync(ffmpegPath)) {
        logger.error(`[${requestId}] Tools not found for fallback`);
        if (!res.headersSent) {
            return res.status(500).json({ error: "Streaming tools not available" });
        }
        return;
    }

    logger.info(`[${requestId}] Using legacy yt-dlp streaming`);

    let ended = false;
    let startupTimer = null;
    let firstByteSent = false;
    let startupFailureSent = false;
    let ytError = '';
    let ffError = '';
    const clearStartupTimer = () => {
        if (!startupTimer) return;
        clearTimeout(startupTimer);
        startupTimer = null;
    };
    const markEnd = () => {
        if (ended) return;
        ended = true;
        endOperation('pendingStreams');
    };

    const audioFormat = quality === 'low' ? 'worstaudio/worst' : 'bestaudio/best';

    const ytDlpArgs = [
        "-f", audioFormat,
        "-o", "-",
        "--no-playlist",
        "--force-ipv4",
        ...getYtDlpJsRuntimeArgs(),
        ...getYtDlpRemoteComponentsArgs(),
        ...getYtDlpExtractorArgs(),
        ...getCookieArgs()
    ];

    ytDlpArgs.push(videoUrl);

    const yt = spawn(String(ytDlpPath), ytDlpArgs, {
        env: { ...process.env, YTDLP_NODE: process.execPath }
    });

    const ff = spawn(String(ffmpegPath), [
        "-hide_banner", "-loglevel", "warning",
        "-i", "pipe:0",
        "-vn", // No video
        "-acodec", "libmp3lame",
        "-f", "mp3",
        "-b:a", quality === 'low' ? "96k" : "192k",
        "-"
    ]);
    activeProcesses.add(yt);
    activeProcesses.add(ff);

    let cleanupStarted = false;
    const removeLegacyCleanupListeners = () => {
        req.off?.('aborted', cleanupStreams);
        res.off('close', cleanupStreams);
        res.off('finish', cleanupStreams);
    };
    const cleanupStreams = () => {
        if (cleanupStarted) return;
        cleanupStarted = true;
        removeLegacyCleanupListeners();
        clearStartupTimer();
        try {
            yt.stdout.unpipe(ff.stdin);
        } catch (error) {
            logger.warn(`[${requestId}] Failed to unpipe legacy streams: ${error.message}`);
        }
        try {
            if (!ff.stdin.destroyed) ff.stdin.destroy();
        } catch (error) {
            logger.warn(`[${requestId}] Failed to destroy legacy ffmpeg stdin: ${error.message}`);
        }
        void terminateProcessTree(yt, 'SIGTERM');
        void terminateProcessTree(ff, 'SIGTERM');
        activeProcesses.delete(yt);
        activeProcesses.delete(ff);
        markEnd();
    };

    const failBeforeFirstByte = (status, error, details) => {
        if (startupFailureSent || firstByteSent) return;
        startupFailureSent = true;
        cleanupStreams();

        if (!res.headersSent && !res.destroyed && !res.writableEnded) {
            res.status(status).json({
                error,
                details,
                retryable: true,
            });
            return;
        }

        if (!res.destroyed && !res.writableEnded) {
            res.destroy(new Error(details));
        }
    };

    const handlePipeError = (label, error) => {
        if (!isExpectedStreamError(error)) {
            logger.warn(`[${requestId}] ${label} stream error: ${error.message}`);
        }
        if (isExpectedStreamError(error)) {
            cleanupStreams();
        }
    };

    yt.stderr.on('data', (data) => {
        const msg = data.toString();
        if (msg.includes('ERROR') || msg.includes('WARNING')) {
            logger.warn(`[yt-dlp][${requestId}] ${msg.trim()}`);
        }
    });

    yt.stdout.on('error', (error) => handlePipeError('yt-dlp stdout', error));
    ff.stdin.on('error', (error) => handlePipeError('ffmpeg stdin', error));
    ff.stdout.on('error', (error) => handlePipeError('ffmpeg stdout', error));
    res.on('error', (error) => handlePipeError('response', error));
    req.once('aborted', cleanupStreams);
    res.once('close', cleanupStreams);
    res.once('finish', cleanupStreams);

    if (isClientDisconnected(req, res)) {
        cleanupStreams();
        return;
    }

    yt.stdout.pipe(ff.stdin);

    ff.stdout.on('data', () => {
        if (firstByteSent) return;

        firstByteSent = true;
        clearStartupTimer();

        if (!res.headersSent) {
            res.setHeader("Content-Type", "audio/mpeg");
            res.setHeader("Transfer-Encoding", "chunked");
            res.setHeader("Cache-Control", "no-cache");
            res.setHeader("X-Stream-Mode", "legacy-ytdlp");
        }

        if (PERF_LOG) {
            logger.info(`[PERF][${requestId}] LEGACY_FIRST_BYTE first_byte_ms=${Date.now() - perfStart}`);
        }
    });

    yt.stderr.on('data', (data) => {
        ytError += data.toString();
    });

    ff.stderr.on('data', (data) => {
        const msg = data.toString();
        // Ignore stats/info lines usually containing 'size=', 'time=', etc.
        if (!msg.includes('size=') && (msg.includes('Error') || msg.includes('Warning') || msg.includes('Fail'))) {
            logger.warn(`[ffmpeg][${requestId}] ${msg.trim()}`);
        }
        ffError += msg;
    });

    const startupTimeoutMs = getLegacyStreamStartupTimeoutMs();
    startupTimer = setTimeout(() => {
        const details = `Legacy yt-dlp fallback did not produce audio within ${startupTimeoutMs}ms`;
        logger.warn(`[${requestId}] ${details}`);
        failBeforeFirstByte(504, 'Legacy stream startup timed out', details);
    }, startupTimeoutMs);

    ff.stdout.pipe(res);

    yt.on('error', (error) => {
        activeProcesses.delete(yt);
        if (!firstByteSent) {
            logger.error(`[${requestId}] yt-dlp failed to start: ${error.message}`);
            failBeforeFirstByte(502, 'Legacy yt-dlp failed to start', error.message);
            return;
        }
        logger.warn(`[${requestId}] yt-dlp process error after audio started: ${error.message}`);
        cleanupStreams();
    });

    ff.on('error', (error) => {
        activeProcesses.delete(ff);
        if (!firstByteSent) {
            logger.error(`[${requestId}] ffmpeg failed to start: ${error.message}`);
            failBeforeFirstByte(502, 'Legacy ffmpeg failed to start', error.message);
            return;
        }
        logger.warn(`[${requestId}] ffmpeg process error after audio started: ${error.message}`);
        cleanupStreams();
    });

    yt.on('close', (code) => {
        activeProcesses.delete(yt);
        if (code !== 0 && !firstByteSent) {
            const details = ytError.trim() || `yt-dlp exited with code ${code}`;
            logger.error(`[${requestId}] yt-dlp failed before audio with code ${code}: ${details}`);
            failBeforeFirstByte(502, 'Legacy yt-dlp failed before audio started', details);
            return;
        }
        try {
            if (!ff.stdin.destroyed && !ff.stdin.writableEnded) ff.stdin.end();
        } catch (error) {
            logger.warn(`[${requestId}] Failed to end legacy ffmpeg stdin after yt-dlp close: ${error.message}`);
        }
    });

    ff.on('close', (code) => {
        removeLegacyCleanupListeners();
        activeProcesses.delete(ff);
        try {
            yt.stdout.unpipe(ff.stdin);
        } catch (error) {
            logger.warn(`[${requestId}] Failed to unpipe legacy streams after ffmpeg close: ${error.message}`);
        }
        try {
            if (!ff.stdin.destroyed) ff.stdin.destroy();
        } catch (error) {
            logger.warn(`[${requestId}] Failed to destroy legacy ffmpeg stdin after close: ${error.message}`);
        }
        if (!cleanupStarted) {
            void terminateProcessTree(yt, 'SIGTERM');
            activeProcesses.delete(yt);
        }
        if (code !== 0 && !firstByteSent) {
            const details = ffError.trim() || `ffmpeg exited with code ${code}`;
            logger.error(`[${requestId}] ffmpeg failed before audio with code ${code}: ${details}`);
            failBeforeFirstByte(502, 'Legacy ffmpeg failed before audio started', details);
            return;
        }
        markEnd();
    });

};
