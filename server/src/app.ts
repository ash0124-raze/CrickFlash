import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AppConfig, loadConfig } from './config.js';
import { PostgresMatchStore } from './db/postgresStore.js';
import { seedDatabase } from './db/seed.js';
import { SqliteMatchStore } from './db/sqliteStore.js';
import { MatchStore } from './db/store.js';
import { BallSimulator } from './engine/simulator.js';
import { isOriginAllowed, securityHeadersMiddleware } from './middleware/security.js';
import { LocalPubSubBus, PubSubBus, RedisPubSubBus } from './pubsub/bus.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';
import { AiService } from './services/aiService.js';
import { AuthService } from './services/authService.js';
import { CricketDataSyncService } from './services/cricketDataSync.js';
import { GoogleAuthService, GoogleTokenVerifier } from './services/googleAuth.js';
import { MemoryRateLimiter, RateLimiter, RedisRateLimiter } from './services/rateLimiter.js';
import { WsHub } from './services/wsHub.js';

export interface AppRuntime {
  app: express.Express;
  server: http.Server;
  config: AppConfig;
  store: MatchStore;
  pubsub: PubSubBus;
  wsHub: WsHub;
  simulator: BallSimulator;
  cricketDataSync: CricketDataSyncService;
  ai: AiService;
  auth: AuthService;
  googleAuth: GoogleAuthService;
  rateLimiter: RateLimiter;
  start(port?: number): Promise<number>;
  stop(): Promise<void>;
}

export interface CreateRuntimeOptions {
  config?: Partial<AppConfig>;
  store?: MatchStore;
  pubsub?: PubSubBus;
  rateLimiter?: RateLimiter;
  googleVerifier?: GoogleTokenVerifier;
  skipSeed?: boolean;
}

export async function createAppRuntime(options: CreateRuntimeOptions = {}): Promise<AppRuntime> {
  const config = loadConfig(options.config);
  const startedAt = Date.now();

  const store: MatchStore =
    options.store ??
    (config.databaseUrl
      ? new PostgresMatchStore(config.databaseUrl)
      : new SqliteMatchStore(config.sqlitePath));

  await store.init();
  if (!options.skipSeed) {
    await seedDatabase(store, config);
  }

  const pubsub: PubSubBus =
    options.pubsub ??
    (config.redisUrl ? new RedisPubSubBus(config.redisUrl) : new LocalPubSubBus());

  const rateLimiter: RateLimiter =
    options.rateLimiter ??
    (config.redisUrl ? new RedisRateLimiter(config.redisUrl) : new MemoryRateLimiter());

  const auth = new AuthService(config.jwtSecret);
  const googleAuth = new GoogleAuthService(config, options.googleVerifier);
  const ai = new AiService(config);

  let simulatorRef: BallSimulator | null = null;
  let cricketSyncRef: CricketDataSyncService | null = null;
  const wsHub = new WsHub(store, pubsub, {
    config,
    onViewerActivity: () => {
      simulatorRef?.notifyActivity();
      cricketSyncRef?.triggerIfStale();
    },
  });
  const simulator = new BallSimulator(
    store,
    wsHub,
    ai,
    config.simulatorIntervalMs,
    config.pauseSimulatorWhenIdle
  );
  simulatorRef = simulator;

  const cricketDataSync = new CricketDataSyncService(config, store, wsHub, ai);
  cricketSyncRef = cricketDataSync;

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware(config));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (config.corsOrigins.length > 0) {
          const normalized = origin.trim().replace(/\/+$/, '');
          callback(null, config.corsOrigins.includes(normalized));
          return;
        }
        if (!config.isProd) {
          const ok = isOriginAllowed(origin, undefined, config);
          callback(null, ok);
          return;
        }
        callback(null, false);
      },
      credentials: false,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      env: config.nodeEnv,
      db: store.driver,
      pubsub: pubsub.kind,
      aiProvider: config.llmProvider,
      simulatorIdlePaused: simulator.isIdlePaused('demo'),
      cricketDataEnabled: cricketDataSync.isEnabled(),
      connectedClients: wsHub.getConnectedCount(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.use('/api/auth', createAuthRouter(store, auth, rateLimiter, config, googleAuth));
  app.use(
    '/api/matches',
    createMatchesRouter({
      store,
      auth,
      ai,
      wsHub,
      simulator,
      rateLimiter,
      config,
      cricketDataSync,
    })
  );

  // Serve built React PWA client in production / single-port mode if client/dist exists
  const clientDistDir = path.resolve(process.cwd(), '..', 'client', 'dist');
  const altClientDistDir = path.resolve(process.cwd(), 'client', 'dist');
  const staticDir = fs.existsSync(clientDistDir)
    ? clientDistDir
    : fs.existsSync(altClientDistDir)
    ? altClientDistDir
    : null;

  if (staticDir) {
    app.use(
      express.static(staticDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest') {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (/\-[A-Za-z0-9_-]{6,}\.(js|css|woff2?)$/i.test(base)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[HTTP Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = http.createServer(app);
  wsHub.attachToServer(server);

  return {
    app,
    server,
    config,
    store,
    pubsub,
    wsHub,
    simulator,
    cricketDataSync,
    ai,
    auth,
    googleAuth,
    rateLimiter,
    async start(port = config.port): Promise<number> {
      await new Promise<void>((resolve) => {
        server.listen(port, () => resolve());
      });
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      if (config.enableSimulator) {
        simulator.startAutoLoop(config.showDemoMatch ? 'demo' : null);
      }
      cricketDataSync.startAutoPolling();
      return boundPort;
    },
    async stop(): Promise<void> {
      cricketDataSync.stopAutoPolling();
      simulator.stopAutoLoop();
      await wsHub.close();
      await pubsub.close();
      await rateLimiter.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    },
  };
}
