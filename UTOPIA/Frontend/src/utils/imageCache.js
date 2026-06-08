const IMAGE_CACHE_VERSION = '1.0';
const IMAGE_CACHE_NAME = `music-player-images-${IMAGE_CACHE_VERSION}`;

export const cacheImage = async (url) => {
    if (!url) return;
    if ('caches' in window) {
        try {
            const cache = await caches.open(IMAGE_CACHE_NAME);
            const match = await cache.match(url);
            if (!match) {
                // Fetch and cache
                const response = await fetch(url, { mode: 'no-cors' }); // no-cors for external images
                if (response) {
                    await cache.put(url, response);
                }
            }
        } catch (e) {
            console.warn('Image cache failed', e);
        }
    }
};

export const getCachedImage = async (url) => {
    if (!url) return null;
    if ('caches' in window) {
        try {
            const cache = await caches.open(IMAGE_CACHE_NAME);
            const response = await cache.match(url);
            if (response) {
                return URL.createObjectURL(await response.blob());
            }
        } catch (e) {
            console.error('Error fetching cached image', e);
        }
    }
    return null;
};

export const clearOldImages = async () => {
    if ('caches' in window) {
        try {
            const cache = await caches.open(IMAGE_CACHE_NAME);
            const requests = await cache.keys();
            const oneWeekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);

            // Note: Response date header might not exist for opaque responses (no-cors)
            // This logic relies on having access to headers or custom metadata which we don't easily have with opaque responses
            // For now, checks are limited.

            // Simple strategy: Clear everything if we wanted to purge, or just rely on browser LRU.
            // We will perform a basic check where possible.
        } catch (e) {
            // ignore
        }
    }
};
