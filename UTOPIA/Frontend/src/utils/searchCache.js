const cloneTrack = (track) => {
  if (!track || typeof track !== 'object') return track;

  return {
    ...track,
    thumbnails: Array.isArray(track.thumbnails)
      ? track.thumbnails.map(thumbnail => (
        thumbnail && typeof thumbnail === 'object'
          ? { ...thumbnail }
          : thumbnail
      ))
      : track.thumbnails,
  };
};

export const cloneSearchResults = (data) => (
  Array.isArray(data) ? data.map(cloneTrack) : []
);

export function createSearchResultCache({ ttlMs, now = Date.now } = {}) {
  const cache = new Map();
  const ttl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
    ? Number(ttlMs)
    : 120000;

  return {
    get(key) {
      const cached = cache.get(key);

      if (cached && now() - cached.timestamp < ttl) {
        return cloneSearchResults(cached.data);
      }

      if (cached) {
        cache.delete(key);
      }

      return null;
    },

    set(key, data) {
      const stored = cloneSearchResults(data);
      cache.set(key, { data: stored, timestamp: now() });
      return cloneSearchResults(stored);
    },

    clear() {
      cache.clear();
    },

    get size() {
      return cache.size;
    },
  };
}
