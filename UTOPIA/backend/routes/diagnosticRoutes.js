/**
 * Diagnostic routes for performance auditing and debugging
 */
import express from 'express';
import logger from '../utils/logger.js';
import { createYoutubeiClient, youtubeiContext, musicContext } from '../utils/youtubei.js';
import { validateVideoId } from '../utils/validation.js';

const router = express.Router();

// Track performance metrics
const performanceMetrics = {
    requests: 0,
    errors: 0,
    totalLatency: 0,
    startTime: Date.now()
};

/**
 * GET /api/diagnostic/performance
 * Get overall performance metrics
 */
router.get('/performance', (req, res) => {
    const uptime = Date.now() - performanceMetrics.startTime;
    const avgLatency = performanceMetrics.requests > 0
        ? Math.round(performanceMetrics.totalLatency / performanceMetrics.requests)
        : 0;

    res.json({
        status: 'OK',
        uptime: {
            ms: uptime,
            formatted: `${Math.floor(uptime / 3600000)}h ${Math.floor((uptime % 3600000) / 60000)}m`
        },
        requests: {
            total: performanceMetrics.requests,
            errors: performanceMetrics.errors,
            errorRate: performanceMetrics.requests > 0
                ? (performanceMetrics.errors / performanceMetrics.requests * 100).toFixed(2) + '%'
                : '0%'
        },
        latency: {
            averageMs: avgLatency
        },
        memory: {
            heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + 'MB',
            heapTotal: Math.round(process.memoryUsage().heapTotal / 1024 / 1024) + 'MB',
            rss: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB'
        },
        timestamp: new Date().toISOString()
    });
});

/**
 * GET /api/diagnostic/health
 * Simple health check
 */
router.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString()
    });
});

/**
 * POST /api/diagnostic/log
 * Log a diagnostic message from frontend
 */
router.post('/log', (req, res) => {
    const { level = 'info', message, data } = req.body;

    const logFn = logger[level] || logger.info;
    logFn(`[Frontend] ${message}`, data);

    res.json({ success: true });
});

/**
 * Record request metrics (middleware helper)
 */
export const recordRequest = (latency, isError = false) => {
    performanceMetrics.requests++;
    performanceMetrics.totalLatency += latency;
    if (isError) {
        performanceMetrics.errors++;
    }
};


/**
 * GET /api/diagnostic/innertube-test/:videoId
 * Compare Standard vs Music Context responses
 */
router.get('/innertube-test/:videoId', async (req, res) => {
    const { videoId } = req.params;
    const apiKey = process.env.INNERTUBE_API_KEY || process.env.YT_API_KEY;

    if (!apiKey) {
        return res.status(500).json({ error: 'No API key configured' });
    }

    if (!validateVideoId(videoId)) {
        return res.status(400).json({ error: 'Invalid Video ID' });
    }

    try {
        // 1. Standard Web Client Request
        const stdClient = createYoutubeiClient(apiKey, youtubeiContext);
        const stdStart = Date.now();
        const stdResponse = await stdClient.post('/next', {
            ...youtubeiContext,
            videoId
        }).catch(e => ({ error: e.message }));
        const stdLatency = Date.now() - stdStart;

        // 2. Music Client Request
        const musicClient = createYoutubeiClient(apiKey, musicContext);
        const musicStart = Date.now();
        const musicResponse = await musicClient.post('/next', {
            ...musicContext,
            videoId
        }).catch(e => ({ error: e.message }));
        const musicLatency = Date.now() - musicStart;

        // Extract some identifiable info to prove the difference
        const extractInfo = (data) => {
            if (data?.error) return { error: data.error };

            // Look for specific music renderers vs standard video renderers
            const hasMusicRenderers = JSON.stringify(data).includes('musicResponsiveListItemRenderer');
            const hasCompactVideoRenderers = JSON.stringify(data).includes('compactVideoRenderer');

            return {
                responseSize: JSON.stringify(data).length,
                hasMusicRenderers,
                hasCompactVideoRenderers,
                // Top level connection/endpoints often differ
            };
        };

        res.json({
            videoId,
            standard: {
                latency: stdLatency,
                clientName: 'WEB',
                result: extractInfo(stdResponse?.data || stdResponse)
            },
            music: {
                latency: musicLatency,
                clientName: 'WEB_REMIX',
                result: extractInfo(musicResponse?.data || musicResponse)
            },
            conclusion: 'Compare "result" objects. Music context should have Music Renderers.'
        });

    } catch (error) {
        res.status(500).json({
            error: 'Test failed',
            details: error.message
        });
    }
});

/**
 * GET /api/diagnostic/resolution-test/:videoId
 * Test each resolution engine individually to debug failures
 */
router.get('/resolution-test/:videoId', async (req, res) => {
    const { videoId } = req.params;

    if (!validateVideoId(videoId)) {
        return res.status(400).json({ error: 'Invalid Video ID' });
    }

    const results = {
        videoId,
        tests: {},
        timestamp: new Date().toISOString()
    };

    // Test 1: ANDROID_MUSIC via PlayerService
    try {
        const playerServiceModule = await import('../src/services/PlayerService.js');
        const ps = playerServiceModule.default;
        await ps.initialize();

        const start = Date.now();
        const streamData = await ps.getBestAudioStream(videoId);
        const elapsed = Date.now() - start;

        results.tests.ANDROID_MUSIC = {
            success: !!streamData?.url,
            elapsed,
            hasUrl: !!streamData?.url,
            bitrate: streamData?.bitrate,
            itag: streamData?.itag
        };
    } catch (error) {
        results.tests.ANDROID_MUSIC = {
            success: false,
            error: error.message
        };
    }

    // Test 2: TV_CLIENT via YouTube.js
    try {
        const { Innertube, UniversalCache } = await import('youtubei.js');
        const start = Date.now();

        const yt = await Innertube.create({
            cache: new UniversalCache(false),
            generate_session_locally: true,
        });

        const info = await yt.getInfo(videoId);
        const formats = info.streaming_data?.adaptive_formats || [];
        const audioFormat = formats.find(f => f.itag === 251) || formats.find(f => f.itag === 140) || formats.find(f => f.has_audio);

        let url = null;
        let decipherType = null;
        let formatDetails = null;

        if (audioFormat) {
            formatDetails = {
                itag: audioFormat.itag,
                hasUrl: !!audioFormat.url,
                hasDecipher: typeof audioFormat.decipher === 'function',
                mimeType: audioFormat.mime_type,
                bitrate: audioFormat.bitrate
            };

            if (audioFormat.url) {
                url = audioFormat.url;
                decipherType = 'none';
            } else if (typeof audioFormat.decipher === 'function') {
                try {
                    url = await audioFormat.decipher(yt.session.player);
                    decipherType = 'decipher success';
                } catch (e) {
                    decipherType = 'decipher failed: ' + e.message;
                }
            } else {
                decipherType = 'missing url and decipher function';
            }
        }

        const elapsed = Date.now() - start;

        results.tests.TV_CLIENT = {
            success: !!url,
            elapsed,
            formatsFound: formats.length,
            audioFormatsFound: formats.filter(f => f.mime_type?.includes('audio')).length,
            hasUrl: !!url,
            decipherType,
            formatDetails
        };
    } catch (error) {
        results.tests.TV_CLIENT = {
            success: false,
            error: error.message
        };
    }

    res.json(results);
});

/**
 * GET /api/diagnostic/channel-search-test
 * Test if channel search is working properly
 */
router.get('/channel-search-test', async (req, res) => {
    const query = req.query.q || 'top music artists';
    const requestId = Date.now().toString();

    try {
        const { Innertube, UniversalCache } = await import('youtubei.js');
        const start = Date.now();

        const yt = await Innertube.create({
            cache: new UniversalCache(false),
            generate_session_locally: true,
        });

        const searchResults = await yt.search(query, { type: 'channel' });
        const elapsed = Date.now() - start;

        const channels = (searchResults.channels || []).slice(0, 10).map(c => {
            const channelId = c.id || c.author?.id || c.channel_id;
            let name = 'Unknown';
            if (typeof c.author === 'string') name = c.author;
            else if (c.author?.name) name = c.author.name;
            else if (c.name) name = c.name;
            else if (c.title?.text) name = c.title.text;

            return {
                id: channelId,
                name: name,
                subscriberCount: c.subscriber_count?.text || 'N/A'
            };
        });

        res.json({
            status: 'OK',
            query: query,
            channelSearchSupported: true,
            channelsFound: channels.length,
            channels: channels,
            elapsedMs: elapsed,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            status: 'ERROR',
            error: error.message,
            channelSearchSupported: false,
            timestamp: new Date().toISOString()
        });
    }
});

/**
 * GET /api/diagnostic/normalize-test
 * Test if volume normalization is properly configured
 */
router.get('/normalize-test', async (req, res) => {
    try {
        const fs = await import('fs');
        const { getToolPaths } = await import('../utils/tools.js');
        const { ffmpegPath } = getToolPaths();

        const ffmpegExists = fs.existsSync(ffmpegPath);

        // Check if loudnorm filter is available in ffmpeg
        let loudnormAvailable = false;
        if (ffmpegExists) {
            const { spawn } = await import('child_process');

            const checkResult = await new Promise((resolve) => {
                const proc = spawn(ffmpegPath, ['-filters']);
                let output = '';
                proc.stdout.on('data', d => output += d.toString());
                proc.stderr.on('data', d => output += d.toString());
                proc.on('close', () => resolve(output));
            });

            loudnormAvailable = checkResult.includes('loudnorm');
        }

        res.json({
            status: 'OK',
            normalizeVolumeFeature: {
                backendImplemented: true,
                ffmpegExists: ffmpegExists,
                loudnormFilterAvailable: loudnormAvailable,
                filterCommand: 'loudnorm=I=-16:TP=-1.5:LRA=11',
                howToUse: 'Add ?normalize=true to /api/youtube/mp3 endpoint'
            },
            testUrl: '/api/youtube/mp3?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ&normalize=true',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            status: 'ERROR',
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

export default router;
