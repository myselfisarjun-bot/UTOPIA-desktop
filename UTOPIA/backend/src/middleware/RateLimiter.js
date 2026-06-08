/**
 * Rate Limiter - Simple queue-based concurrency limiter
 * 
 * Prevents overwhelming YouTube's API with too many concurrent requests.
 * Uses a bounded queue to serialize requests beyond the concurrency limit.
 */

import logger from '../../utils/logger.js';

class RateLimiter {
    constructor(options = {}) {
        this.maxConcurrent = options.maxConcurrent || 5;
        this.activeCount = 0;
        this.queue = [];
        this.stats = {
            totalRequests: 0,
            queuedRequests: 0,
            completedRequests: 0,
            failedRequests: 0,
            maxQueueDepth: 0,
        };
    }

    /**
     * Enqueue a function to be executed with rate limiting
     * @param {Function} fn - Async function to execute
     * @returns {Promise} - Resolves with the function's result
     */
    async enqueue(fn) {
        this.stats.totalRequests++;

        if (this.activeCount < this.maxConcurrent) {
            // Slot available, execute immediately
            return this._execute(fn);
        }

        // Queue the request
        this.stats.queuedRequests++;
        this.stats.maxQueueDepth = Math.max(this.stats.maxQueueDepth, this.queue.length + 1);

        return new Promise((resolve, reject) => {
            this.queue.push({
                fn,
                resolve,
                reject,
            });
        });
    }

    /**
     * Execute a function and manage concurrency
     */
    async _execute(fn) {
        this.activeCount++;

        try {
            const result = await fn();
            this.stats.completedRequests++;
            return result;
        } catch (error) {
            this.stats.failedRequests++;
            throw error;
        } finally {
            this.activeCount--;
            this._processQueue();
        }
    }

    /**
     * Process next item in queue if slot available
     */
    _processQueue() {
        if (this.queue.length === 0 || this.activeCount >= this.maxConcurrent) {
            return;
        }

        const { fn, resolve, reject } = this.queue.shift();

        this._execute(fn)
            .then(resolve)
            .catch(reject);
    }

    /**
     * Get current stats for diagnostics
     */
    getStats() {
        return {
            ...this.stats,
            activeCount: this.activeCount,
            queueLength: this.queue.length,
            maxConcurrent: this.maxConcurrent,
        };
    }

    /**
     * Reset stats (for testing)
     */
    resetStats() {
        this.stats = {
            totalRequests: 0,
            queuedRequests: 0,
            completedRequests: 0,
            failedRequests: 0,
            maxQueueDepth: 0,
        };
    }
}

// Export singleton instance
const rateLimiter = new RateLimiter({ maxConcurrent: 5 });
export default rateLimiter;

export { RateLimiter, rateLimiter };
