/**
 * Visitor ID Service - Generates and caches YouTube visitor data
 * 
 * The visitorData token is required for YouTube API requests to identify
 * the session. It's generated once and reused across requests.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import logger from '../../utils/logger.js';

// Cache directory
const CACHE_DIR = path.resolve('./cache/.innertube');
const VISITOR_CACHE_FILE = path.join(CACHE_DIR, 'visitor-data.json');

class VisitorIdService {
    constructor() {
        this.visitorData = null;
        this.initialized = false;
        this.initPromise = null;
    }

    /**
     * Load or generate visitor ID
     * @returns {Promise<string>} The visitor data token
     */
    async loadVisitorId() {
        // Return cached if available
        if (this.visitorData) {
            return this.visitorData;
        }

        // Prevent duplicate initialization
        if (this.initPromise) {
            return this.initPromise;
        }

        this.initPromise = this._doLoad();

        try {
            return await this.initPromise;
        } finally {
            this.initPromise = null;
        }
    }

    async _doLoad() {
        try {
            // Try to load from cache
            if (fs.existsSync(VISITOR_CACHE_FILE)) {
                const cached = JSON.parse(fs.readFileSync(VISITOR_CACHE_FILE, 'utf8'));

                // Validate cached data
                if (cached.visitorData && cached.createdAt) {
                    // Use cached data if less than 7 days old
                    const age = Date.now() - cached.createdAt;
                    if (age < 7 * 24 * 60 * 60 * 1000) {
                        this.visitorData = cached.visitorData;
                        this.initialized = true;
                        logger.info('[VisitorIdService] Loaded from cache');
                        return this.visitorData;
                    }
                }
            }
        } catch (error) {
            logger.warn('[VisitorIdService] Failed to load cache:', error.message);
        }

        // Generate new visitor data
        this.visitorData = this._generateVisitorData();
        this.initialized = true;

        // Save to cache
        await this._saveToCache();

        logger.info('[VisitorIdService] Generated new visitor data');
        return this.visitorData;
    }

    /**
     * Generate a visitor data token
     * Format matches YouTube's base64-encoded protobuf structure
     */
    _generateVisitorData() {
        // Generate a random visitor ID (11 characters, base64-like)
        const visitorId = this._generateRandomId(11);

        // Create a simple protobuf-like structure
        // Field 1: visitor ID string
        // This is a simplified version - YouTube uses protobuf
        const timestamp = Math.floor(Date.now() / 1000);

        // Encode as base64 (simplified - real implementation uses protobuf)
        const data = `\x0a\x0b${visitorId}\x28${this._encodeVarint(timestamp)}`;
        const encoded = Buffer.from(data).toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=/g, '');

        return `Cgt${encoded}`;
    }

    /**
     * Generate a random ID string
     */
    _generateRandomId(length) {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
        const bytes = crypto.randomBytes(length);
        let result = '';
        for (let i = 0; i < length; i++) {
            result += chars[bytes[i] % chars.length];
        }
        return result;
    }

    /**
     * Encode a number as a varint (simplified)
     */
    _encodeVarint(value) {
        const bytes = [];
        while (value > 127) {
            bytes.push((value & 0x7f) | 0x80);
            value >>>= 7;
        }
        bytes.push(value);
        return String.fromCharCode(...bytes);
    }

    /**
     * Save visitor data to cache
     */
    async _saveToCache() {
        try {
            // Ensure cache directory exists
            if (!fs.existsSync(CACHE_DIR)) {
                fs.mkdirSync(CACHE_DIR, { recursive: true });
            }

            fs.writeFileSync(VISITOR_CACHE_FILE, JSON.stringify({
                visitorData: this.visitorData,
                createdAt: Date.now(),
            }), 'utf8');

            logger.info('[VisitorIdService] Saved to cache');
        } catch (error) {
            logger.warn('[VisitorIdService] Failed to save cache:', error.message);
        }
    }

    /**
     * Check if service is initialized
     */
    isInitialized() {
        return this.initialized;
    }

    /**
     * Force regeneration of visitor data
     */
    async refresh() {
        this.visitorData = null;
        this.initialized = false;
        return this.loadVisitorId();
    }

    /**
     * Get current visitor data without loading
     */
    getVisitorData() {
        return this.visitorData;
    }
}

// Export singleton
const visitorIdService = new VisitorIdService();
export default visitorIdService;

export { VisitorIdService, visitorIdService };
