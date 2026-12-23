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
import { LocalPubSubBus, PubSubBus, RedisPubSubBus } from './pubsub/bus.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';
import { AiService } from './services/aiService.js';
import { AuthService } from './services/authService.js';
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
  ai: AiService;
  auth: AuthService;
  rateLimiter: RateLimiter;
  start(port?: number): Promise<number>;
  stop(): Promise<void>;
}

export interface CreateRuntimeOptions {
  config?: Partial<AppConfig>;
  store?: MatchStore;
  pubsub?: PubSubBus;
  rateLimiter?: RateLimiter;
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
  const ai = new AiService(config);
  const wsHub = new WsHub(store, pubsub);
  const simulator = new BallSimulator(store, wsHub, ai, config.simulatorIntervalMs);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      db: store.driver,
      pubsub: pubsub.kind,
      aiProvider: config.llmProvider,
      connectedClients: wsHub.getConnectedCount(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.use('/api/auth', createAuthRouter(store, auth));
  app.use(
    '/api/matches',
    createMatchesRouter({
      store,
      auth,
      ai,
      wsHub,
      simulator,
      rateLimiter,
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
    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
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
    ai,
    auth,
    rateLimiter,
    async start(port = config.port): Promise<number> {
      await new Promise<void>((resolve) => {
        server.listen(port, () => resolve());
      });
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      if (config.enableSimulator) {
        simulator.startAutoLoop('demo');
      }
      return boundPort;
    },
    async stop(): Promise<void> {
      simulator.stopAutoLoop();
      await wsHub.close();
      await pubsub.close();
      await rateLimiter.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    },
  };
}
