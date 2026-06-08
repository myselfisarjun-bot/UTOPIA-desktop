export const MEDIA_ITEM_MODEL_VERSION = 1;

const YOUTUBE_WATCH_BASE = 'https://www.youtube.com/watch';

const normalizeSourceType = (item) => {
  const rawType = String(item?.source?.type || item?.sourceType || '').trim().toLowerCase();

  if (item?.isLocal || rawType === 'localfile' || rawType === 'local-file') return 'local';
  if (rawType === 'spotify') return 'spotify';
  if (rawType === 'podcast') return 'podcast';

  return 'youtube';
};

const toLegacySourceType = (sourceType) => {
  switch (sourceType) {
    case 'local':
      return 'LocalFile';
    case 'spotify':
      return 'Spotify';
    case 'podcast':
      return 'Podcast';
    case 'youtube':
    default:
      return 'YouTube';
  }
};

const buildYoutubeWatchUrl = (videoId) => {
  if (!videoId) return '';
  const params = new URLSearchParams({ v: videoId });
  return `${YOUTUBE_WATCH_BASE}?${params.toString()}`;
};

const resolveSourceId = (item, sourceType) => {
  if (item?.source?.id) return item.source.id;
  if (item?.sourceId) return item.sourceId;
  if (item?.videoId) return item.videoId;
  if (item?.spotifyId) return item.spotifyId;
  if (item?.uri && sourceType === 'spotify') return item.uri;
  return item?.id || '';
};

const buildSource = (item, sourceType, sourceId) => ({
  ...(item?.source && typeof item.source === 'object' ? item.source : {}),
  type: sourceType,
  id: sourceId,
  url: sourceType === 'local'
    ? item?.url || item?.source?.url || ''
    : item?.source?.url || item?.webpageUrl || item?.url || buildYoutubeWatchUrl(sourceId),
  provider: item?.source?.provider || toLegacySourceType(sourceType),
  fileName: sourceType === 'local' ? item?.fileName || item?.source?.fileName || '' : item?.source?.fileName,
  sessionId: sourceType === 'local' ? item?.localSessionId || item?.source?.sessionId || '' : item?.source?.sessionId,
});

const buildPlayback = (item, sourceType, sourceId, source) => ({
  ...(item?.playback && typeof item.playback === 'object' ? item.playback : {}),
  type: sourceType === 'local' ? 'local-file' : 'remote-stream',
  sourceType,
  sourceId,
  resolver: sourceType === 'youtube' ? 'youtube-mp3' : item?.playback?.resolver || sourceType,
  url: sourceType === 'local' ? source.url : item?.playback?.url || '',
  expiresAt: sourceType === 'local' ? null : item?.playback?.expiresAt || null,
});

const buildArtwork = (item) => ({
  ...(item?.artwork && typeof item.artwork === 'object' ? item.artwork : {}),
  thumbnail: item?.thumbnail || item?.artwork?.thumbnail || '',
  thumbnailHigh: item?.thumbnailHigh || item?.artwork?.thumbnailHigh || item?.thumbnail || '',
});

export const normalizeTrackMediaItem = (item) => {
  if (!item || typeof item !== 'object') {
    return item;
  }

  const sourceType = normalizeSourceType(item);
  const sourceId = resolveSourceId(item, sourceType);
  const source = buildSource(item, sourceType, sourceId);

  return {
    ...item,
    mediaItemVersion: MEDIA_ITEM_MODEL_VERSION,
    mediaType: 'track',
    sourceType: toLegacySourceType(sourceType),
    sourceId,
    source,
    playback: buildPlayback(item, sourceType, sourceId, source),
    artwork: buildArtwork(item),
    ...(sourceType === 'local' ? { isLocal: true, url: source.url } : {}),
  };
};

export const normalizeTrackMediaItems = (items) => (
  Array.isArray(items) ? items.map(normalizeTrackMediaItem) : []
);
