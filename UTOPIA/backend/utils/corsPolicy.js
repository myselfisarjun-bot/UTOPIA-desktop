const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3002',
  'http://localhost:3004',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3002',
  'http://127.0.0.1:3004',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];

const LOOPBACK_HOST_PATTERN = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;

export const parseCorsOriginList = (value = '') => (
  String(value)
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
);

export const buildAllowedCorsOrigins = (extraOrigins = process.env.UTOPIA_CORS_ORIGINS) => (
  new Set([
    ...DEFAULT_ALLOWED_ORIGINS,
    ...parseCorsOriginList(extraOrigins),
  ])
);

export const isLoopbackHostname = (hostname = '') => (
  LOOPBACK_HOST_PATTERN.test(String(hostname).trim())
);

export const isLoopbackBackendHost = (host = '') => {
  const normalized = String(host || '').trim().toLowerCase();
  if (!normalized || normalized === '0.0.0.0' || normalized === '::') return false;
  return isLoopbackHostname(normalized);
};

export const isAllowedCorsOrigin = ({
  origin,
  host = '127.0.0.1',
  allowedOrigins = buildAllowedCorsOrigins(),
} = {}) => {
  if (!origin) return true;
  if ((origin === 'null' || origin === 'file://') && isLoopbackBackendHost(host)) return true;
  if (allowedOrigins.has(origin)) return true;

  if (!isLoopbackBackendHost(host)) return false;

  try {
    const parsedOrigin = new URL(origin);
    return ['http:', 'https:'].includes(parsedOrigin.protocol) &&
      isLoopbackHostname(parsedOrigin.hostname);
  } catch (error) {
    return false;
  }
};
