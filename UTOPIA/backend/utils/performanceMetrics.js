/**
 * Performance Metrics Tracking Utility
 * Centralizes performance monitoring across the backend
 */
import logger from './logger.js';

// Metrics storage
const metrics = {
    search: {
        count: 0,
        totalLatency: 0,
        errors: 0
    },
    playback: {
        count: 0,
        totalLatency: 0,
        errors: 0
    },
    circuitBreaker: {
        trips: 0,
        lastTrip: null
    },
    operations: new Map()
};

/**
 * Record search latency
 * Supports legacy usage:
 *   recordSearchLatency(latencyMs)
 *   recordSearchLatency(query, cached, latencyMs, usedInnertube, resultCount)
 */
export const recordSearchLatency = (latencyOrQuery, _cached, latencyMs) => {
    const resolvedLatency = typeof latencyOrQuery === 'number'
        ? latencyOrQuery
        : (typeof latencyMs === 'number' ? latencyMs : null);

    if (!Number.isFinite(resolvedLatency)) return;

    metrics.search.count++;
    metrics.search.totalLatency += resolvedLatency;
};

/**
 * Record playback latency
 * Supports legacy usage:
 *   recordPlaybackLatency(latencyMs)
 *   recordPlaybackLatency(videoId, stage, latencyMs)
 */
export const recordPlaybackLatency = (latencyOrVideoId, _stage, latencyMs) => {
    const resolvedLatency = typeof latencyOrVideoId === 'number'
        ? latencyOrVideoId
        : (typeof latencyMs === 'number' ? latencyMs : null);

    if (!Number.isFinite(resolvedLatency)) return;

    metrics.playback.count++;
    metrics.playback.totalLatency += resolvedLatency;
};

/**
 * Record an error
 * @param {string} category - Error category (search, playback, etc.)
 * @param {Error|string} error - The error object or message
 * @param {string} [route] - Optional route/context
 */
export const recordError = (category, error, route = null) => {
    if (metrics[category]) {
        metrics[category].errors++;
    }
    logger.error(`Performance error [${category}]`, {
        message: error?.message || error,
        stack: error?.stack,
        route: route || undefined
    });
};

/**
 * Record circuit breaker trip
 */
export const recordCircuitBreakerTrip = () => {
    metrics.circuitBreaker.trips++;
    metrics.circuitBreaker.lastTrip = Date.now();
    logger.warn('Circuit breaker tripped');
};

/**
 * Start timing an operation
 * @param {string} operationId - Unique identifier for the operation
 * @returns {string} - The operation ID for ending the operation
 */
export const startOperation = (operationId) => {
    metrics.operations.set(operationId, {
        startTime: Date.now(),
        id: operationId
    });
    return operationId;
};

/**
 * End timing an operation
 * @param {string} operationId - The operation ID from startOperation
 * @param {string} category - Category to record the latency under
 * @returns {number|null} - The duration in ms, or null if operation not found
 */
export const endOperation = (operationId, category = 'search') => {
    const operation = metrics.operations.get(operationId);
    if (!operation) {
        return null;
    }

    const duration = Date.now() - operation.startTime;
    metrics.operations.delete(operationId);

    // Record in appropriate category
    if (category === 'playback') {
        recordPlaybackLatency(duration);
    } else {
        recordSearchLatency(duration);
    }

    return duration;
};

/**
 * Get current metrics snapshot
 * @returns {Object} - Current metrics
 */
export const getMetrics = () => ({
    search: {
        ...metrics.search,
        averageLatency: metrics.search.count > 0
            ? Math.round(metrics.search.totalLatency / metrics.search.count)
            : 0
    },
    playback: {
        ...metrics.playback,
        averageLatency: metrics.playback.count > 0
            ? Math.round(metrics.playback.totalLatency / metrics.playback.count)
            : 0
    },
    circuitBreaker: { ...metrics.circuitBreaker },
    activeOperations: metrics.operations.size
});

/**
 * Reset all metrics
 */
export const resetMetrics = () => {
    metrics.search = { count: 0, totalLatency: 0, errors: 0 };
    metrics.playback = { count: 0, totalLatency: 0, errors: 0 };
    metrics.circuitBreaker = { trips: 0, lastTrip: null };
    metrics.operations.clear();
};
