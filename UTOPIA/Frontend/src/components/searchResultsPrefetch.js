const VALID_QUALITY = new Set(['low', 'medium', 'high']);

const normalizeQuality = (quality) => (
  VALID_QUALITY.has(quality) ? quality : 'high'
);

export const createSearchResultsPrefetchPlan = (searchResults, settings = {}) => {
  const quality = normalizeQuality(settings?.audioQuality);
  const videoIds = Array.isArray(searchResults)
    ? searchResults
      .map(track => track?.id)
      .filter(id => id && id !== 'undefined')
      .slice(0, 5)
    : [];

  return {
    videoIds,
    quality,
    dedupeKey: `${quality}:${videoIds.join(',')}`,
  };
};
