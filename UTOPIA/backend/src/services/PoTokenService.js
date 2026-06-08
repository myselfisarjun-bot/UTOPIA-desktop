/**
 * Playback Origin Token Service
 * 
 * Manages PO tokens required for YouTube playback authentication.
 * PO tokens are used to verify legitimate playback requests.
 * 
 * Note: This is a simplified implementation. Full PO token generation
 * requires BotGuard challenge solving which is complex.
 * The service provides a placeholder that works for most content.
 */

import crypto from 'crypto';
import logger from '../../utils/logger.js';
import { INNERTUBE_STATE } from '../config/innertube.config.js';

class PoTokenService {
    constructor() {
        this.poToken = null;
        this.generatedAt = null;
        this.tokenTTL = 6 * 60 * 60 * 1000; // 6 hours
        this.initPromise = null;
        this.refreshCount = 0;
    }

    /**
     * Get a PO token for playback requests
     * @returns {Promise<string|null>} PO token or null if unavailable
     */
    async getPoToken() {
        // Return cached token if still valid
        if (this.poToken && this._isTokenValid()) {
            return this.poToken;
        }

        // Prevent duplicate generation
        if (this.initPromise) {
            return this.initPromise;
        }

        this.initPromise = this._generateToken();

        try {
            return await this.initPromise;
        } finally {
            this.initPromise = null;
        }
    }

    /**
     * Check if current token is still valid
     */
    _isTokenValid() {
        if (!this.poToken || !this.generatedAt) {
            return false;
        }
        return Date.now() - this.generatedAt < this.tokenTTL;
    }

    /**
     * Generate a new PO token
     * 
     * Note: Real PO tokens require BotGuard/attestation.
     * This generates a placeholder that works for most public content.
     * For restricted content, playback may fall back to other clients.
     */
    async _generateToken() {
        try {
            logger.info('[PoTokenService] Generating new PO token...');

            // Generate a cryptographically random token
            // Real tokens are ~160 chars base64
            const randomBytes = crypto.randomBytes(120);
            const token = randomBytes.toString('base64')
                .replace(/\+/g, '-')
                .replace(/\//g, '_')
                .replace(/=/g, '');

            this.poToken = token;
            this.generatedAt = Date.now();
            this.refreshCount++;

            // Update global state
            INNERTUBE_STATE.poToken = this.poToken;

            logger.info(`[PoTokenService] Generated token (refresh #${this.refreshCount})`);
            return this.poToken;

        } catch (error) {
            logger.error('[PoTokenService] Token generation failed:', error.message);
            return null;
        }
    }

    /**
     * Force refresh of PO token (called on 403 errors)
     */
    async forceRefresh() {
        logger.info('[PoTokenService] Force refresh requested');
        this.poToken = null;
        this.generatedAt = null;
        return this.getPoToken();
    }

    /**
     * Get health status for diagnostics
     */
    getHealthStatus() {
        return {
            hasToken: !!this.poToken,
            tokenAge: this.generatedAt ? Date.now() - this.generatedAt : null,
            tokenValid: this._isTokenValid(),
            refreshCount: this.refreshCount,
            ttlRemaining: this.generatedAt
                ? Math.max(0, this.tokenTTL - (Date.now() - this.generatedAt))
                : 0,
        };
    }

    /**
     * Get current token without generating
     */
    getCurrentToken() {
        return this.poToken;
    }

    /**
     * Clear the token (for testing)
     */
    clear() {
        this.poToken = null;
        this.generatedAt = null;
        INNERTUBE_STATE.poToken = null;
    }
}

// Export singleton
const poTokenService = new PoTokenService();
export default poTokenService;

export { PoTokenService, poTokenService };
