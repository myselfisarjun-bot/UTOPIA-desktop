export const LYRICS_STORAGE_PREFIX = 'utopia:lyrics-cache:';
export const LYRICS_STORAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const getDefaultStorage = () => {
    if (typeof window === 'undefined') return null;
    return window.localStorage || null;
};

const storageKeyFor = (cacheKey) => cacheKey ? `${LYRICS_STORAGE_PREFIX}${cacheKey}` : null;

export const readStoredLyrics = (cacheKey, options = {}) => {
    const storage = options.storage || getDefaultStorage();
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : LYRICS_STORAGE_TTL_MS;
    const storageKey = storageKeyFor(cacheKey);

    if (!storage || !storageKey) return null;

    try {
        const rawValue = storage.getItem(storageKey);
        if (!rawValue) return null;

        const entry = JSON.parse(rawValue);
        if (!entry || typeof entry !== 'object' || !entry.data || !Number.isFinite(entry.savedAt)) {
            storage.removeItem(storageKey);
            return null;
        }

        if (now - entry.savedAt > ttlMs) {
            storage.removeItem(storageKey);
            return null;
        }

        return entry.data;
    } catch (error) {
        try {
            storage.removeItem(storageKey);
        } catch {
            // Ignore cleanup failures; reads should fail closed.
        }
        return null;
    }
};

export const writeStoredLyrics = (cacheKey, data, options = {}) => {
    const storage = options.storage || getDefaultStorage();
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const storageKey = storageKeyFor(cacheKey);

    if (!storage || !storageKey || !data) return false;

    try {
        storage.setItem(storageKey, JSON.stringify({
            savedAt: now,
            data,
        }));
        return true;
    } catch (error) {
        return false;
    }
};
