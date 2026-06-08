/**
 * Prewarm routes for URL pre-resolution
 * These routes allow the frontend to pre-resolve stream URLs for reduced playback latency
 */
import express from 'express';
import { prewarmStreamResource, getResolverDiagnostics } from '../utils/streamUrlCache.js';
import logger from '../utils/logger.js';
import { validateQuality, validateVideoId } from '../utils/validation.js';

const router = express.Router();
const isDevelopment = () => process.env.NODE_ENV === 'development';
const devErrorDetails = (error) => (
    isDevelopment() ? { details: error.message } : {}
);

export const prewarmVideoForQuality = async (
    videoId,
    quality,
    {
        prewarmUrlImpl = (requestedVideoId, requestedQuality) => prewarmStreamResource({
            videoId: requestedVideoId,
            quality: requestedQuality,
            variant: 'default',
            priority: 'low',
        }),
        now = Date.now,
    } = {}
) => {
    const start = now();
    await prewarmUrlImpl(videoId, quality);
    return { videoId, success: true, duration: now() - start };
};

/**
 * POST /api/prewarm
 * Prewarm a single video URL
 * Body: { videoId: string }
 */
router.post('/', async (req, res) => {
    const { videoId } = req.body;
    let quality;

    if (!videoId) {
        return res.status(400).json({ error: 'videoId is required' });
    }

    if (!validateVideoId(videoId)) {
        return res.status(400).json({ error: 'Invalid videoId format' });
    }

    try {
        quality = validateQuality(req.body?.quality, { strict: true });
    } catch (error) {
        return res.status(400).json({ error: 'Invalid quality', details: error.message });
    }

    try {
        const startTime = Date.now();
        await prewarmStreamResource({ videoId, quality, variant: 'default', priority: 'low' });
        const duration = Date.now() - startTime;

        logger.info(`Prewarmed URL for ${videoId}:${quality} in ${duration}ms`);

        res.json({
            success: true,
            videoId,
            quality,
            resolveTimeMs: duration,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        logger.error('Prewarm failed', { videoId, error: error.message });
        res.status(500).json({
            success: false,
            error: 'Failed to prewarm stream URL',
            ...devErrorDetails(error),
            videoId
        });
    }
});

/**
 * POST /api/prewarm/batch
 * Prewarm multiple video URLs
 * Body: { videoIds: string[] }
 */
router.post('/batch', async (req, res) => {
    const { videoIds } = req.body;
    let quality;

    if (!videoIds || !Array.isArray(videoIds)) {
        return res.status(400).json({ error: 'videoIds array is required' });
    }

    try {
        quality = validateQuality(req.body?.quality, { strict: true });
    } catch (error) {
        return res.status(400).json({ error: 'Invalid quality', details: error.message });
    }

    const requestedIds = videoIds.slice(0, 10);
    const invalidIds = requestedIds.filter(videoId => !validateVideoId(videoId));
    if (invalidIds.length > 0) {
        return res.status(400).json({
            error: 'Invalid videoId format',
            invalidVideoIds: invalidIds
        });
    }

    const startTime = Date.now();
    const results = await Promise.allSettled(
        requestedIds.map(async (videoId) => {
            try {
                return await prewarmVideoForQuality(videoId, quality);
            } catch (error) {
                return {
                    videoId,
                    success: false,
                    error: 'Failed to prewarm stream URL',
                    ...devErrorDetails(error)
                };
            }
        })
    );

    const duration = Date.now() - startTime;
    const successes = results.filter(r => r.status === 'fulfilled' && r.value.success).length;

    logger.info(`Batch prewarm: ${successes}/${videoIds.length} in ${duration}ms`);

    res.json({
        success: true,
        quality,
        totalTimeMs: duration,
        results: results.map(r => r.status === 'fulfilled' ? r.value : { success: false }),
        timestamp: new Date().toISOString()
    });
});

/**
 * GET /api/prewarm/stats
 * Get cache statistics
 */
router.get('/stats', async (req, res) => {
    try {
        const diagnostics = await getResolverDiagnostics();
        res.json({
            success: true,
            ...diagnostics.cache,
            resolverProvider: diagnostics.provider,
            variants: diagnostics.variants,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Failed to read prewarm stats',
            ...devErrorDetails(error)
        });
    }
});

export default router;
