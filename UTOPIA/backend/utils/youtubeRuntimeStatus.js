const KEYLESS_SEARCH_PROVIDER = 'youtubei.js keyless session';
const STREAM_RESOLVER_PROVIDER = 'yt-dlp stream resolver';

export const buildYoutubeRuntimeStatus = (apiKeys = []) => {
  const apiKeyCount = Array.isArray(apiKeys) ? apiKeys.filter(Boolean).length : 0;

  return {
    runtimeConfigured: true,
    apiKeyConfigured: apiKeyCount > 0,
    apiKeyCount,
    searchProvider: KEYLESS_SEARCH_PROVIDER,
    streamResolverProvider: STREAM_RESOLVER_PROVIDER,
    apiKeyOnlyDiagnosticsAvailable: apiKeyCount > 0,
  };
};

export const buildHealthPayload = ({ apiKeys = [], timestamp = new Date().toISOString() } = {}) => {
  const youtube = buildYoutubeRuntimeStatus(apiKeys);

  return {
    status: 'OK',
    message: 'UTOPIA backend is running',
    timestamp,
    youtubeApiConfigured: youtube.apiKeyConfigured,
    youtubeRuntimeConfigured: youtube.runtimeConfigured,
    youtube,
  };
};
