/**
 * Cipher Service - Signature Decipher and N-Token Handling
 * 
 * Extracts and caches cipher functions from YouTube's base.js player file.
 * 
 * ❌ Never cache base.js for more than 24 hours (algorithm changes break playback)
 * ❌ Never attempt regex parsing without fallback (YouTube obfuscates aggressively)
 * ❌ Never execute base.js in main thread (use isolated VM context)
 */

import axios from 'axios';
import vm from 'vm';
import fs from 'fs';
import path from 'path';
import { INNERTUBE_CONFIG, INNERTUBE_STATE } from '../config/innertube.config.js';
import logger from '../../utils/logger.js';

// Cache directory for base.js
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_DIR = path.resolve(__dirname, '../../cache/.innertube');
const BASE_JS_CACHE = path.join(CACHE_DIR, 'base.js');
const CIPHER_META_CACHE = path.join(CACHE_DIR, 'cipher-meta.json');

class CipherService {
    constructor() {
        this.baseJsUrl = null;
        this.baseJsCode = null;
        this.decipherFunction = null;
        this.nTokenFunction = null;
        this.signatureTimestamp = null;
        this.lastRefresh = null;
        this.initPromise = null;
    }

    /**
     * Fetch and cache player's base.js file
     * RUN DAILY (signature changes ~24-72hrs)
     */
    async initializeCipher() {
        // Prevent duplicate initialization
        if (this.initPromise) {
            return this.initPromise;
        }

        this.initPromise = this._doInitialize();
        try {
            return await this.initPromise;
        } finally {
            this.initPromise = null;
        }
    }

    async _doInitialize() {
        try {
            // Check if we can use cached version
            if (await this.loadFromCache()) {
                logger.info('[CipherService] Loaded from cache');
                return;
            }

            logger.info('[CipherService] Fetching fresh base.js...');

            // ==== GET LATEST BASE.JS URL ====
            const playerResponse = await axios.get('https://music.youtube.com', {
                headers: {
                    'User-Agent': INNERTUBE_CONFIG.USER_AGENT,
                    'Accept': 'text/html,application/xhtml+xml',
                },
                timeout: 15000,
            });

            // Find player script URL - multiple patterns
            let jsUrl = null;

            // Pattern 1: jsUrl in ytcfg
            const jsUrlMatch = playerResponse.data.match(/"jsUrl":"([^"]+)"/);
            if (jsUrlMatch) {
                jsUrl = jsUrlMatch[1];
            }

            // Pattern 2: PLAYER_JS_URL
            if (!jsUrl) {
                const playerJsMatch = playerResponse.data.match(/PLAYER_JS_URL['"]?\s*[:=]\s*['"]([^'"]+)['"]/);
                if (playerJsMatch) {
                    jsUrl = playerJsMatch[1];
                }
            }

            // Pattern 3: Look for base.js in script tags (more flexible)
            if (!jsUrl) {
                const baseJsMatch = playerResponse.data.match(/\/s\/player\/[a-zA-Z0-9]+\/[a-zA-Z0-9_.]+\/base\.js/);
                if (baseJsMatch) {
                    jsUrl = baseJsMatch[0];
                }
            }

            // Pattern 4: Fallback to www.youtube.com if music matches fail
            if (!jsUrl) {
                logger.info('[CipherService] Falling back to www.youtube.com for base.js discovery...');
                const ytResponse = await axios.get('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    },
                    timeout: 10000,
                });
                const ytJsUrlMatch = ytResponse.data.match(/"jsUrl":"([^"]+)"/) || ytResponse.data.match(/\/s\/player\/[a-zA-Z0-9]+\/[a-zA-Z0-9_.]+\/base\.js/);
                if (ytJsUrlMatch) {
                    jsUrl = ytJsUrlMatch[1] || ytJsUrlMatch[0];
                }
            }

            if (!jsUrl) {
                throw new Error('Could not find player JS URL in page');
            }

            // Ensure absolute URL
            if (jsUrl.startsWith('/')) {
                jsUrl = 'https://www.youtube.com' + jsUrl;
            } else if (!jsUrl.startsWith('http')) {
                jsUrl = 'https://www.youtube.com/' + jsUrl;
            }

            this.baseJsUrl = jsUrl;
            logger.info(`[CipherService] Found base.js: ${jsUrl}`);

            // ==== DOWNLOAD BASE.JS ====
            const baseJsResponse = await axios.get(this.baseJsUrl, {
                headers: {
                    'User-Agent': INNERTUBE_CONFIG.USER_AGENT,
                },
                timeout: 30000,
            });

            this.baseJsCode = baseJsResponse.data;

            // ==== EXTRACT SIGNATURE TIMESTAMP ====
            this.signatureTimestamp = this.extractSignatureTimestamp(this.baseJsCode);
            INNERTUBE_STATE.signatureTimestamp = this.signatureTimestamp;

            // ==== EXTRACT DECIPHER FUNCTION ====
            this.decipherFunction = this.extractDecipherFunction(this.baseJsCode);

            // ==== EXTRACT N-TOKEN FUNCTION ====
            this.nTokenFunction = this.extractNTokenFunction(this.baseJsCode);

            this.lastRefresh = Date.now();

            // Cache the results
            await this.saveToCache();

            logger.info(`[CipherService] Initialized - signatureTimestamp: ${this.signatureTimestamp}`);

        } catch (error) {
            logger.error(`[CipherService] Initialization failed: ${error.message}`, {
                stack: error.stack,
                url: this.baseJsUrl
            });

            // Try to use cached even if expired
            if (await this.loadFromCache(true)) {
                logger.warn('[CipherService] Using expired cache as fallback');
                return;
            }

            // Set default timestamp
            this.signatureTimestamp = 19600;
            INNERTUBE_STATE.signatureTimestamp = this.signatureTimestamp;
            // Don't rethrow to allow fallback engines to work
            // throw error; 
        }
    }

    /**
     * Extract signature timestamp from base.js
     */
    extractSignatureTimestamp(jsCode) {
        // Pattern 1: signatureTimestamp:12345
        const match1 = jsCode.match(/signatureTimestamp[:\s]*(\d+)/);
        if (match1) {
            return parseInt(match1[1], 10);
        }

        // Pattern 2: sts:12345
        const match2 = jsCode.match(/[,{]sts[:\s]*(\d+)/);
        if (match2) {
            return parseInt(match2[1], 10);
        }

        // Pattern 3: "signatureTimestamp":12345
        const match3 = jsCode.match(/"signatureTimestamp"\s*:\s*(\d+)/);
        if (match3) {
            return parseInt(match3[1], 10);
        }

        logger.warn('[CipherService] Could not find signature timestamp, using default');
        return 19600;
    }

    /**
     * Extract signature decipher function from base.js
     */
    extractDecipherFunction(jsCode) {
        try {
            // Step 1: Find the signature function name
            // Looking for the pattern that starts with split("") and ends with join("")
            const sigFuncPatterns = [
                /\b([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*a\s*\)\s*{\s*a\s*=\s*a\s*\.split\s*\(\s*""\s*\)/,
                /\b([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*([a-zA-Z0-9_$]+)\s*\)\s*{\s*\2\s*=\s*\2\s*\.split\s*\(\s*""\s*\)/,
                /([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*a\s*\)\s*{\s*var\s+b\s*=\s*a\s*\.split\s*\(\s*""\s*\)/,
                /([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*a\s*\)\s*{\s*a\s*=\s*a\s*\.split\s*\(\s*''\s*\)/,
                /\bc\s*&&\s*\(a=([a-zA-Z0-9_$]+)\(decodeURIComponent\(a\)\)/,
                /\b([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*a\s*\)\s*{\s*a\s*=\s*a\s*\.split\s*\(\s*""\s*\);.+?return\s+a\.join\(""\)}/,
                /(?:\b|[^a-zA-Z0-9_$])([a-zA-Z0-9_$]+)\s*=\s*function\([a-zA-Z0-9_$]+\)\{.[^}]*?\.split\(""\)/,
            ];

            let sigFuncName = null;
            let sigFuncMatch = null;

            for (const pattern of sigFuncPatterns) {
                sigFuncMatch = jsCode.match(pattern);
                if (sigFuncMatch) {
                    sigFuncName = sigFuncMatch[1];
                    break;
                }
            }

            if (!sigFuncName) {
                logger.warn('[CipherService] Could not find signature function pattern');
                return null;
            }

            logger.info(`[CipherService] Found signature function: ${sigFuncName}`);

            // Step 2: Extract the full function body
            const funcRegex = new RegExp(
                `${escapeRegex(sigFuncName)}\\s*=\\s*function\\s*\\([a-zA-Z]+\\)\\s*{[^}]+(?:\\{[^}]*\\}[^}]*)*}`,
                'g'
            );
            const funcMatch = jsCode.match(funcRegex);

            if (!funcMatch) {
                logger.warn('[CipherService] Could not extract signature function body');
                return null;
            }

            const funcBody = funcMatch[0];

            // Step 3: Find helper object name (e.g., XX in XX.YY(a,N))
            const helperMatch = funcBody.match(/([a-zA-Z0-9_$]+)\.[a-zA-Z0-9_$]+\(a,\d+\)/);
            let helperObject = '';

            if (helperMatch) {
                const helperName = helperMatch[1];

                // Extract helper object definition
                const helperRegex = new RegExp(
                    `var\\s+${escapeRegex(helperName)}\\s*=\\s*{[\\s\\S]*?};`,
                    'g'
                );
                const helperObjMatch = jsCode.match(helperRegex);

                if (helperObjMatch) {
                    helperObject = helperObjMatch[0];
                }
            }

            // Step 4: Create executable function in VM
            const code = `
        ${helperObject}
        ${funcBody}
        var decipher = ${sigFuncName};
      `;

            const sandbox = {};
            vm.createContext(sandbox);
            vm.runInContext(code, sandbox, { timeout: 1000 });

            if (typeof sandbox.decipher !== 'function') {
                throw new Error('Decipher function not created');
            }

            logger.info('[CipherService] Decipher function extracted successfully');
            return sandbox.decipher;

        } catch (error) {
            logger.error('[CipherService] Failed to extract decipher function:', error.message);
            return null;
        }
    }

    /**
     * Extract n-token throttle unthrottle function from base.js
     */
    extractNTokenFunction(jsCode) {
        try {
            // Find n-token transform function
            // Pattern: var b=a.split(""),c=[...manipulation of b...];return b.join("")

            // First, find the function that transforms 'n' parameter
            const nFuncPatterns = [
                // Pattern 1: Named function 
                /\b([a-zA-Z0-9_$]+)\s*=\s*function\s*\(\s*a\s*\)\s*{\s*var\s+b\s*=\s*a\s*\.split\s*\(\s*""\s*\)[^}]+return\s+b\s*\.join\s*\(\s*""\s*\)\s*}/,
                // Pattern 2: Look for enhanced n-token function
                /function\s*\(\s*a\s*\)\s*{\s*var\s+b\s*=\s*a\s*\.split\s*\(\s*""\s*\);[^}]+b\s*\.join\s*\(\s*""\s*\)\s*}/,
            ];

            let nFuncBody = null;

            for (const pattern of nFuncPatterns) {
                const match = jsCode.match(pattern);
                if (match) {
                    nFuncBody = match[0];
                    break;
                }
            }

            if (!nFuncBody) {
                logger.warn('[CipherService] N-token function not found');
                return null;
            }

            // Create executable function
            const sandbox = {};
            vm.createContext(sandbox);

            const code = `var unthrottle = ${nFuncBody.includes('function') ? nFuncBody : 'function(a){' + nFuncBody + '}'}`;
            vm.runInContext(code, sandbox, { timeout: 1000 });

            if (typeof sandbox.unthrottle !== 'function') {
                throw new Error('N-token function not created');
            }

            logger.info('[CipherService] N-token function extracted successfully');
            return sandbox.unthrottle;

        } catch (error) {
            logger.warn('[CipherService] Failed to extract n-token function:', error.message);
            return null;
        }
    }

    /**
     * Decipher signature
     */
    decipherSignature(signature) {
        if (!this.decipherFunction) {
            throw new Error('Cipher not initialized. Call initializeCipher() first.');
        }

        try {
            return this.decipherFunction(signature);
        } catch (error) {
            logger.error('[CipherService] Signature decipher failed:', error.message);
            throw error;
        }
    }

    /**
     * Unthrottle n-token
     */
    unthrottleNToken(nToken) {
        if (!this.nTokenFunction) {
            // If n-token function not available, return original
            logger.warn('[CipherService] N-token function not available');
            return nToken;
        }

        try {
            return this.nTokenFunction(nToken);
        } catch (error) {
            logger.warn('[CipherService] N-token unthrottle failed:', error.message);
            return nToken;
        }
    }

    /**
     * Check if cipher needs refresh
     */
    needsRefresh() {
        if (!this.lastRefresh) return true;
        return Date.now() - this.lastRefresh > INNERTUBE_CONFIG.CIPHER_TTL_MS;
    }

    /**
     * Get signature timestamp
     */
    getSignatureTimestamp() {
        return this.signatureTimestamp || INNERTUBE_STATE.signatureTimestamp || 19600;
    }

    /**
     * Save cipher state to cache
     */
    async saveToCache() {
        try {
            if (!fs.existsSync(CACHE_DIR)) {
                fs.mkdirSync(CACHE_DIR, { recursive: true });
            }

            // Save base.js
            if (this.baseJsCode) {
                logger.debug(`[CipherService] Saving base.js to ${BASE_JS_CACHE} (${this.baseJsCode.length} bytes)`);
                fs.writeFileSync(BASE_JS_CACHE, this.baseJsCode, 'utf8');
            }

            // Save metadata
            const meta = {
                baseJsUrl: this.baseJsUrl,
                signatureTimestamp: this.signatureTimestamp,
                lastRefresh: this.lastRefresh,
            };
            logger.debug(`[CipherService] Saving metadata to ${CIPHER_META_CACHE}`);
            fs.writeFileSync(CIPHER_META_CACHE, JSON.stringify(meta), 'utf8');

            logger.info('[CipherService] Saved to cache');
        } catch (error) {
            console.error('[CipherService] Failed to save cache:', error);
            logger.error('[CipherService] Failed to save cache:', error.message);
        }
    }

    /**
     * Load cipher state from cache
     */
    async loadFromCache(ignoreExpiry = false) {
        try {
            if (!fs.existsSync(CIPHER_META_CACHE) || !fs.existsSync(BASE_JS_CACHE)) {
                return false;
            }

            const meta = JSON.parse(fs.readFileSync(CIPHER_META_CACHE, 'utf8'));

            // Check expiry
            if (!ignoreExpiry && Date.now() - meta.lastRefresh > INNERTUBE_CONFIG.CIPHER_TTL_MS) {
                logger.info('[CipherService] Cache expired');
                return false;
            }

            // Load base.js and re-extract functions
            this.baseJsCode = fs.readFileSync(BASE_JS_CACHE, 'utf8');
            this.baseJsUrl = meta.baseJsUrl;
            this.signatureTimestamp = meta.signatureTimestamp;
            this.lastRefresh = meta.lastRefresh;

            INNERTUBE_STATE.signatureTimestamp = this.signatureTimestamp;

            // Re-extract functions
            this.decipherFunction = this.extractDecipherFunction(this.baseJsCode);
            this.nTokenFunction = this.extractNTokenFunction(this.baseJsCode);

            return true;
        } catch (error) {
            logger.error('[CipherService] Failed to load cache:', error.message);
            return false;
        }
    }
}

// Helper to escape regex special chars
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Export singleton
const cipherService = new CipherService();
export default cipherService;

export {
    CipherService,
    cipherService,
};
