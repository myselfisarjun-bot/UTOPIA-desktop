/**
 * Player Service - Main InnerTube Player API Handler
 * 
 * Handles /player endpoint requests for ANDROID_MUSIC client.
 * Extracts streams, deciphers signatures, and unthrottles n-tokens.
 * 
 * ❌ Never omit params: 'EgIIAhgA' (Android client requires this encoding)
 * ❌ Never skip attestationRequestData (causes silent failures)
 * ❌ Never trust url parameter without verifying playabilityStatus
 */

import axios from 'axios';
import {
    INNERTUBE_CONFIG,
    INNERTUBE_STATE,
    buildClientContext,
    buildRequestHeaders
} from '../config/innertube.config.js';
import visitorIdService from './VisitorIdService.js';
import poTokenService from './PoTokenService.js';
import cipherService from './CipherService.js';
import rateLimiter from '../middleware/RateLimiter.js';
import logger from '../../utils/logger.js';
// Cookies removed - not needed for standard content

class PlayerService {
    constructor() {
        this.initPromise = null;
        this.initialized = false;
    }

    /**
     * Initialize all dependencies
     */
    async initialize() {
        if (this.initialized) return;

        if (this.initPromise) {
            return this.initPromise;
        }

        this.initPromise = this._doInitialize();

        try {
            await this.initPromise;
            this.initialized = true;
        } finally {
            this.initPromise = null;
        }
    }

    async _doInitialize() {
        logger.info('[PlayerService] Initializing...');

        try {
            // Initialize all services in parallel for faster startup
            await Promise.all([
                visitorIdService.loadVisitorId(),
                cipherService.initializeCipher(),
                poTokenService.getPoToken().catch(e => {
                    logger.warn('[PlayerService] PoToken pre-init failed (will retry on first request):', e.message);
                })
            ]);

            logger.info('[PlayerService] Initialization complete - all services pre-warmed');
        } catch (error) {
            logger.error('[PlayerService] Initialization failed:', error.message);
            // Continue anyway - some functionality may still work
        }
    }

    /**
     * Get stream URLs for a video
     * @param {string} videoId - YouTube video ID
     * @returns {Promise<Array>} Array of stream objects
     */
    async getPlayerData(videoId) {
        const startTime = Date.now();

        try {
            // ==== ENSURE ALL PREREQUISITES ====
            const [visitorData, poToken] = await Promise.all([
                visitorIdService.loadVisitorId(),
                poTokenService.getPoToken(),
            ]);

            // Ensure cipher is fresh
            if (cipherService.needsRefresh()) {
                await cipherService.initializeCipher().catch(e => {
                    logger.warn('[PlayerService] Cipher refresh failed:', e.message);
                });
            }

            // ==== BUILD PLAYER REQUEST PAYLOAD ====
            const payload = {
                videoId: videoId,
                context: buildClientContext(visitorData),
                playbackContext: {
                    contentPlaybackContext: {
                        signatureTimestamp: cipherService.getSignatureTimestamp(),
                        referer: 'https://music.youtube.com',
                    },
                },
                contentCheckOk: true,
                racyCheckOk: true,
                params: 'CgIIAQ==', // Required for Android client
            };

            // Add PO token if available
            if (poToken && poToken.length > 50) {
                payload.serviceIntegrityDimensions = {
                    poToken: poToken,
                };
            }

            // ==== EXECUTE REQUEST WITH RATE LIMITING ====
            const response = await rateLimiter.enqueue(async () => {
                const headers = buildRequestHeaders(visitorData);

                return axios.post(
                    `${INNERTUBE_CONFIG.INNERTUBE_API}${INNERTUBE_CONFIG.PLAYER_ENDPOINT}?key=${INNERTUBE_CONFIG.API_KEY}`,
                    payload,
                    {
                        headers,
                        timeout: INNERTUBE_CONFIG.REQUEST_TIMEOUT_MS,
                        validateStatus: (status) => status < 500,
                    }
                );
            });

            // ==== VALIDATE RESPONSE ====
            if (response.status === 403) {
                logger.warn(`[PlayerService] 403 for ${videoId}, forcing PO token refresh`);
                await poTokenService.forceRefresh();
                throw new Error('Forbidden - PO token refreshed, retry');
            }

            if (response.status === 429) {
                logger.error(`[PlayerService] Rate limited for ${videoId}`);
                throw new Error('Rate limited - back off and retry');
            }

            const playabilityStatus = response.data?.playabilityStatus;

            if (playabilityStatus?.status !== 'OK') {
                const reason = playabilityStatus?.reason
                    || playabilityStatus?.messages?.[0]
                    || 'Unknown playability error';
                throw new Error(`Video unavailable: ${reason}`);
            }

            // ==== EXTRACT AND PROCESS STREAMS ====
            const streams = this.extractStreams(response.data);

            const resolveTime = Date.now() - startTime;
            logger.info(`[PlayerService] Retrieved ${streams.length} streams for ${videoId} in ${resolveTime}ms`);

            return {
                streams,
                duration: response.data.videoDetails?.lengthSeconds
                    ? parseInt(response.data.videoDetails.lengthSeconds, 10)
                    : 0,
                title: response.data.videoDetails?.title,
                author: response.data.videoDetails?.author,
                resolveTime,
                cached: false,
            };

        } catch (error) {
            const resolveTime = Date.now() - startTime;
            logger.error(`[PlayerService] Failed for ${videoId} in ${resolveTime}ms:`, error.message);

            // ==== IMPLEMENT CIRCUIT BREAKER LOGIC ====
            if (error.response?.status === 403 || error.message.includes('Forbidden')) {
                // Force PO token refresh on 403
                INNERTUBE_STATE.poToken = null;
            }

            throw error;
        }
    }

    /**
     * Extract and decipher stream URLs
     */
    extractStreams(playerData) {
        const streams = [];
        const streamingData = playerData.streamingData;

        if (!streamingData) {
            logger.warn('[PlayerService] No streamingData in response');
            return streams;
        }

        const allFormats = [
            ...(streamingData.adaptiveFormats || []),
            ...(streamingData.formats || []),
        ];

        for (const format of allFormats) {
            // Only process audio formats
            if (!format.mimeType?.includes('audio')) continue;

            try {
                const stream = this.processFormat(format);
                if (stream) {
                    streams.push(stream);
                }
            } catch (error) {
                logger.warn(`[PlayerService] Failed to process format ${format.itag}:`, error.message);
            }
        }

        // Sort by bitrate (highest first)
        streams.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

        return streams;
    }

    /**
     * Process a single format and extract usable URL
     */
    processFormat(format) {
        let url = format.url;
        let needsDecipher = false;

        // Handle ciphered URLs
        if (!url && format.signatureCipher) {
            const cipherParams = new URLSearchParams(format.signatureCipher);
            url = cipherParams.get('url');
            const signature = cipherParams.get('s');
            const sp = cipherParams.get('sp') || 'sig';

            if (signature && url) {
                try {
                    const decipheredSig = cipherService.decipherSignature(signature);
                    url = `${url}&${sp}=${encodeURIComponent(decipheredSig)}`;
                    needsDecipher = true;
                } catch (e) {
                    logger.warn(`[PlayerService] Signature decipher failed for itag ${format.itag}:`, e.message);
                    return null;
                }
            }
        }

        // Handle cipher URL format (alternative)
        if (!url && format.cipher) {
            const cipherParams = new URLSearchParams(format.cipher);
            url = cipherParams.get('url');
            const signature = cipherParams.get('s');
            const sp = cipherParams.get('sp') || 'sig';

            if (signature && url) {
                try {
                    const decipheredSig = cipherService.decipherSignature(signature);
                    url = `${url}&${sp}=${encodeURIComponent(decipheredSig)}`;
                    needsDecipher = true;
                } catch (e) {
                    logger.warn(`[PlayerService] Cipher decipher failed for itag ${format.itag}:`, e.message);
                    return null;
                }
            }
        }

        if (!url) {
            return null;
        }

        // Unthrottle n-token
        try {
            const urlObj = new URL(url);
            const nToken = urlObj.searchParams.get('n');

            if (nToken) {
                const unthrottledN = cipherService.unthrottleNToken(nToken);
                if (unthrottledN !== nToken) {
                    urlObj.searchParams.set('n', unthrottledN);
                    urlObj.searchParams.set('ratebypass', 'yes');
                    url = urlObj.toString();
                }
            }
        } catch (e) {
            logger.warn(`[PlayerService] N-token processing failed for itag ${format.itag}:`, e.message);
        }

        return {
            itag: format.itag,
            bitrate: format.bitrate || format.averageBitrate,
            mimeType: format.mimeType,
            url: url,
            contentLength: format.contentLength ? parseInt(format.contentLength, 10) : null,
            approxDurationMs: format.approxDurationMs ? parseInt(format.approxDurationMs, 10) : null,
            audioQuality: format.audioQuality,
            audioSampleRate: format.audioSampleRate,
            audioChannels: format.audioChannels,
            deciphered: needsDecipher,
        };
    }

    /**
     * Get the best audio stream URL for a video
     * @param {string} videoId - YouTube video ID
     * @returns {Promise<Object>} Best stream with URL and metadata
     */
    async getBestAudioStream(videoId) {
        const result = await this.getPlayerData(videoId);

        if (!result.streams || result.streams.length === 0) {
            throw new Error('No audio streams available');
        }

        // Find best stream by preferred itags
        for (const preferredItag of INNERTUBE_CONFIG.PREFERRED_AUDIO_ITAGS) {
            const stream = result.streams.find(s => s.itag === preferredItag);
            if (stream) {
                return {
                    ...stream,
                    duration: result.duration,
                    title: result.title,
                    author: result.author,
                    resolveTime: result.resolveTime,
                };
            }
        }

        // Fall back to highest bitrate
        return {
            ...result.streams[0],
            duration: result.duration,
            title: result.title,
            author: result.author,
            resolveTime: result.resolveTime,
        };
    }

    /**
     * Check service health
     */
    getHealthStatus() {
        return {
            initialized: this.initialized,
            visitorId: visitorIdService.isInitialized(),
            poToken: poTokenService.getHealthStatus(),
            cipher: {
                hasDecipher: !!cipherService.decipherFunction,
                hasNToken: !!cipherService.nTokenFunction,
                signatureTimestamp: cipherService.getSignatureTimestamp(),
                needsRefresh: cipherService.needsRefresh(),
            },
            rateLimiter: rateLimiter.getStats(),
        };
    }
}

// Export singleton
const playerService = new PlayerService();
export default playerService;

export {
    PlayerService,
    playerService,
};
