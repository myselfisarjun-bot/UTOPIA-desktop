// Restart trigger 3 - Enhanced diagnostics
import express from 'express'; // Force restart

import cors from 'cors';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import youtubeRoutes from './routes/youtube.js';
import prewarmRoutes from './routes/prewarmRoutes.js';
import diagnosticRoutes from './routes/diagnosticRoutes.js';
import { cleanupPlayerScripts } from './cleanup.js';
import { validateApiKeyFormat, maskSecret } from './utils/validation.js';
import { buildAllowedCorsOrigins, isAllowedCorsOrigin } from './utils/corsPolicy.js';
import { buildHealthPayload, buildYoutubeRuntimeStatus } from './utils/youtubeRuntimeStatus.js';
import * as audioController from './controllers/audioController.js';
import logger from './utils/logger.js';
import { Platform } from 'youtubei.js';
import vm from 'vm';

// IMPORTANT: Register custom evaluator for youtubei.js deciphering
// This must be done at the top level to ensure all instances are covered.
Platform.shim.eval = (code, env) => {
  if (typeof code !== 'string') return code;
  try {
    const sandbox = { ...env };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    const context = vm.createContext(sandbox);
    return vm.runInContext(code, context, { timeout: 1000 });
  } catch (e) {
    logger.error('[Shim] vm.runInContext failed', { error: e.message, code: code.substring(0, 50) });
    throw e;
  }
};

dotenv.config();

// Global error handlers to catch EPIPE and other unhandled exceptions
process.on('uncaughtException', (err) => {
  console.error('CRITICAL: Uncaught Exception:', err);
  if (err.stack) console.error(err.stack);
  // Don't exit on EPIPE, it might be a transient client disconnect issue
  if (err.code !== 'EPIPE') {
    process.exit(1);
  }
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();
const PORT = process.env.PORT || 5000;
const HOST = process.env.UTOPIA_BACKEND_HOST || '127.0.0.1';
const APP_TOKEN = process.env.UTOPIA_APP_TOKEN || '';
const allowedCorsOrigins = buildAllowedCorsOrigins();

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(cors({
  origin: (origin, callback) => {
    return callback(null, isAllowedCorsOrigin({ origin, host: HOST, allowedOrigins: allowedCorsOrigins }));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-UTOPIA-App-Token'],
}));
app.use(express.json());

const requireAppToken = (req, res, next) => {
  if (!APP_TOKEN) return next();

  const suppliedToken = req.get('X-UTOPIA-App-Token') || req.query.appToken;
  if (suppliedToken === APP_TOKEN) return next();

  return res.status(403).json({ error: 'Forbidden' });
};

const redactRequestQuery = (query) => {
  const redacted = { ...query };
  if (redacted.appToken) {
    redacted.appToken = '[REDACTED]';
  }
  return redacted;
};

// Request logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, { query: redactRequestQuery(req.query) });
  next();
});

const cacheDir = path.resolve("./cache");
if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir);

// Resolve API keys (supports Innertube + legacy names)
const getConfiguredApiKeys = () => ([
  process.env.INNERTUBE_API_KEY,
  process.env.INNERTUBE_API_KEY_1,
  process.env.INNERTUBE_API_KEY_2,
  process.env.INNERTUBE_API_KEY_3,
  process.env.INNERTUBE_API_KEY_4,
  process.env.INNERTUBE_API_KEY_5,
  process.env.YT_API_KEY,
  process.env.YT_API_KEY_1,
  process.env.YT_API_KEY_2,
  process.env.YT_API_KEY_3,
  process.env.YT_API_KEY_4,
  process.env.YT_API_KEY_5,
]).filter(Boolean);

const isLoopbackRequest = (req) => {
  const address = req.ip || req.socket?.remoteAddress || '';
  return address === '127.0.0.1' ||
    address === '::1' ||
    address === '::ffff:127.0.0.1' ||
    address.startsWith('::ffff:127.');
};

const requireLocalDiagnostics = (req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !isLoopbackRequest(req)) {
    return res.status(403).json({ error: 'Diagnostics are only available locally' });
  }

  next();
};

// Run cleanup tasks periodically
setInterval(cleanupPlayerScripts, 60 * 60 * 1000); // Every hour

// Rate limiting - prevent quota abuse
// NOTE: Increased from 30 to 100 to handle cascade failures gracefully
// (each failed track triggers retry + prefetch = ~4 requests, 30 was too aggressive)
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100, // 100 requests per minute (allows ~25 track failures before hitting limit)
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', requireAppToken, limiter);

// Health check
app.get('/health', (req, res) => {
  const apiKeys = getConfiguredApiKeys();
  res.json(buildHealthPayload({ apiKeys }));
});

// Diagnostic endpoint (enhanced with stream URL cache stats and ANDROID_MUSIC)
app.get('/api/diagnostic', requireLocalDiagnostics, async (req, res) => {
  const apiKeys = getConfiguredApiKeys();

  let resolverDiagnostics = {};
  try {
    const { getResolverDiagnostics } = await import('./utils/streamUrlCache.js');
    resolverDiagnostics = await getResolverDiagnostics();
  } catch (e) {
    resolverDiagnostics = { cache: { error: e.message }, provider: 'unavailable' };
  }

  const youtube = buildYoutubeRuntimeStatus(apiKeys, {
    streamResolverProvider: resolverDiagnostics.provider,
  });

  res.json({
    backend: {
      status: 'running',
      patch: 'ANDROID_MUSIC-integration',
      port: PORT,
      nodeVersion: process.version,
      perfLogEnabled: process.env.PERF_LOG === '1',
    },
    youtube,
    resolver: resolverDiagnostics,
    streamCache: resolverDiagnostics.cache,
    streaming: {
      forceYtDlpResolver: process.env.FORCE_YTDLP === '1',
      legacyYtDlpStream: process.env.FORCE_LEGACY_YTDLP_STREAM === '1',
    },
    timestamp: new Date().toISOString(),
  });
});

// ANDROID_MUSIC engine health endpoint
app.get('/api/diagnostic/innertube', requireLocalDiagnostics, async (req, res) => {
  try {
    const { getResolverDiagnostics } = await import('./utils/streamUrlCache.js');
    const diagnostics = await getResolverDiagnostics({ includeHealth: true });

    res.json({
      status: 'OK',
      engines: diagnostics.engines,
      cache: diagnostics.cache,
      resolver: diagnostics,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      status: 'ERROR',
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// Player service detailed health
app.get('/api/diagnostic/player', requireLocalDiagnostics, async (req, res) => {
  try {
    const playerService = await import('./src/services/PlayerService.js');
    await playerService.default.initialize();

    const health = playerService.default.getHealthStatus();

    res.json({
      status: 'OK',
      player: health,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      status: 'ERROR',
      error: error.message,
      available: false,
      timestamp: new Date().toISOString(),
    });
  }
});

// Hybrid stream + cache (delegated to controller)
app.get("/api/youtube/mp3", audioController.streamAudio);

// Routes (keeping existing YouTube API routes)
app.use('/api/youtube', youtubeRoutes);

// Prewarm routes for URL pre-resolution
app.use('/api/prewarm', prewarmRoutes);

// Enhanced diagnostic routes for performance auditing
app.use('/api/diagnostic', requireLocalDiagnostics, diagnosticRoutes);

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error('Unhandled error', { stack: err.stack, error: err.message });
  const statusCode = err.status || err.statusCode || 500;
  const isJsonParseError = err.type === 'entity.parse.failed';
  const response = {
    error: isJsonParseError ? 'Invalid JSON body' : 'Something went wrong!',
  };

  if (process.env.NODE_ENV === 'development') {
    response.details = err.message;
    response.stack = err.stack;
  }

  res.status(isJsonParseError ? 400 : statusCode).json(response);
});

// Graceful shutdown
let shutdownStarted = false;
const shutdown = async () => {
  if (shutdownStarted) return;
  shutdownStarted = true;

  logger.info('Shutting down, cleaning up processes...');
  try {
    await audioController.cleanupAudioProcesses();
  } catch (error) {
    logger.error('Failed to clean up audio processes during shutdown', { error: error.message });
  }
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

app.listen(PORT, HOST, () => {
  const addressHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  const address = `http://${addressHost}:${PORT}`;
  logger.info(`🎵 UTOPIA Backend running on ${address}`);
  logger.info(`📡 Health check: ${address}/health`);
  logger.info(`🔍 Diagnostic: ${address}/api/diagnostic`);
  logger.info(`📊 Performance: ${address}/api/diagnostic/performance`);

  const keys = getConfiguredApiKeys();
  const primaryKey = keys[0];

  if (!primaryKey) {
    const youtube = buildYoutubeRuntimeStatus(keys);
    logger.info(`YouTube runtime ready without API keys (${youtube.searchProvider}, ${youtube.streamResolverProvider})`);
    logger.info('API-key-only diagnostics remain disabled until INNERTUBE_API_KEY or YT_API_KEY is configured.');
  } else if (!validateApiKeyFormat(primaryKey)) {
    logger.warn('❌ WARNING: YouTube API key format appears invalid!');
    logger.warn('   Expected format: AIza followed by 35 characters');
  } else {
    logger.info(`✅ YouTube API key configured (${maskSecret(primaryKey)})`);
  }

  // Warm up Innertube on startup to eliminate cold-start latency
  import('./utils/streamUrlCache.js').then(async ({ getCacheStats }) => {
    logger.info('🔥 Warming up Innertube for fast first-search...');
    try {
      const stats = getCacheStats();
      logger.info(`✅ Innertube warmed up - engine: ${stats.engine}`);
    } catch (e) {
      logger.warn('⚠️ Innertube warm-up failed (will initialize on first request):', e.message);
    }
  });
});
// Restart trigger 01/31/2026 23:25:00 - URL validation fix
