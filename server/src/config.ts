import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isTestRunner =
  process.env.NODE_ENV === 'test' ||
  process.argv.some((arg) => arg.endsWith('.test.ts') || arg.endsWith('.test.js'));

// Load both server/.env (cwd) and project-root .env in non-test runs regardless of cwd
if (!isTestRunner) {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
}

export interface AppConfig {
  nodeEnv: string;
  isProd: boolean;
  port: number;
  instanceId: string;
  jwtSecret: string;
  corsOrigins: string[];
  dbDriver: 'sqlite' | 'postgres';
  sqlitePath: string;
  databaseUrl: string | null;
  redisUrl: string | null;
  enableSimulator: boolean;
  showDemoMatch: boolean;
  pauseSimulatorWhenIdle: boolean;
  simulatorIntervalMs: number;
  wsMaxPerIp: number;
  authRateLimitMax: number;
  askRateLimitMax: number;
  llmProvider: 'gemini' | 'groq' | 'openrouter' | 'local';
  geminiApiKey: string | null;
  geminiModel: string;
  geminiCommentaryMode: 'all' | 'highlights' | 'off';
  groqApiKey: string | null;
  openrouterApiKey: string | null;
  cricketDataApiKey: string | null;
  cricketDataPollIntervalMs: number;
  googleClientId: string | null;
  googleClientSecret: string | null;
  googleCallbackUrl: string | null;
  adminEmail: string | null;
  adminPassword: string | null;
  fanEmail: string | null;
  fanPassword: string | null;
}

const DEFAULT_DEV_SECRET = 'krikbuzz-dev-secret-change-in-prod';

function cleanEnvValue(raw: string | undefined): string | null {
  if (!raw) return null;
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val || null;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = overrides.nodeEnv ?? (process.env.NODE_ENV?.trim() || 'development');
  const isProd = overrides.isProd ?? nodeEnv === 'production';

  const rawJwtSecret = overrides.jwtSecret ?? process.env.JWT_SECRET?.trim();
  if (isProd) {
    if (!rawJwtSecret || rawJwtSecret === DEFAULT_DEV_SECRET || rawJwtSecret.length < 24) {
      throw new Error(
        'FATAL: JWT_SECRET must be explicitly set to a strong secret (>= 24 chars) when NODE_ENV=production'
      );
    }
  }
  const jwtSecret = rawJwtSecret || DEFAULT_DEV_SECRET;

  const rawCors = process.env.CORS_ORIGIN?.trim() || '';
  const corsOrigins =
    overrides.corsOrigins ??
    rawCors
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);

  const databaseUrl =
    overrides.databaseUrl !== undefined
      ? overrides.databaseUrl
      : process.env.DATABASE_URL?.trim() || null;

  const geminiApiKey =
    overrides.geminiApiKey !== undefined
      ? overrides.geminiApiKey
      : process.env.GEMINI_API_KEY?.trim() || null;
  const groqApiKey =
    overrides.groqApiKey !== undefined
      ? overrides.groqApiKey
      : process.env.GROQ_API_KEY?.trim() || null;
  const openrouterApiKey =
    overrides.openrouterApiKey !== undefined
      ? overrides.openrouterApiKey
      : process.env.OPENROUTER_API_KEY?.trim() || null;

  let llmProvider: AppConfig['llmProvider'] = 'local';
  const requestedProvider = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (
    requestedProvider === 'gemini' ||
    requestedProvider === 'groq' ||
    requestedProvider === 'openrouter' ||
    requestedProvider === 'local'
  ) {
    llmProvider = requestedProvider;
  } else if (geminiApiKey) {
    llmProvider = 'gemini';
  } else if (groqApiKey) {
    llmProvider = 'groq';
  } else if (openrouterApiKey) {
    llmProvider = 'openrouter';
  }

  const rawCommMode = process.env.GEMINI_COMMENTARY_MODE?.trim().toLowerCase();
  const geminiCommentaryMode: AppConfig['geminiCommentaryMode'] =
    rawCommMode === 'all' || rawCommMode === 'highlights' || rawCommMode === 'off'
      ? rawCommMode
      : isProd
      ? 'highlights'
      : 'all';

  const pauseIdleEnv = process.env.PAUSE_SIMULATOR_WHEN_IDLE?.trim().toLowerCase();
  const pauseSimulatorWhenIdle =
    overrides.pauseSimulatorWhenIdle ??
    (pauseIdleEnv === 'true' ? true : pauseIdleEnv === 'false' ? false : isProd);

  const adminEmail =
    overrides.adminEmail !== undefined
      ? overrides.adminEmail
      : process.env.ADMIN_EMAIL?.trim().toLowerCase() || (isProd ? null : 'admin@krikbuzz.live');

  const adminPassword =
    overrides.adminPassword !== undefined
      ? overrides.adminPassword
      : process.env.ADMIN_PASSWORD?.trim() || (isProd ? null : 'Admin123!');

  const fanEmail =
    overrides.fanEmail !== undefined
      ? overrides.fanEmail
      : process.env.FAN_EMAIL?.trim().toLowerCase() || (isProd ? null : 'fan@krikbuzz.live');

  const fanPassword =
    overrides.fanPassword !== undefined
      ? overrides.fanPassword
      : process.env.FAN_PASSWORD?.trim() || (isProd ? null : 'Fan123!');

  const cricketDataApiKey =
    overrides.cricketDataApiKey !== undefined
      ? overrides.cricketDataApiKey
      : cleanEnvValue(process.env.CRICKETDATA_API_KEY);

  const googleClientId =
    overrides.googleClientId !== undefined
      ? overrides.googleClientId
      : process.env.GOOGLE_CLIENT_ID?.trim() || null;

  const googleClientSecret =
    overrides.googleClientSecret !== undefined
      ? overrides.googleClientSecret
      : process.env.GOOGLE_CLIENT_SECRET?.trim() || null;

  const googleCallbackUrl =
    overrides.googleCallbackUrl !== undefined
      ? overrides.googleCallbackUrl
      : process.env.GOOGLE_CALLBACK_URL?.trim() || null;

  return {
    nodeEnv,
    isProd,
    port: Number(process.env.PORT || 4000),
    instanceId: process.env.INSTANCE_ID?.trim() || `${os.hostname()}-${process.pid}`,
    jwtSecret,
    corsOrigins,
    dbDriver: databaseUrl ? 'postgres' : 'sqlite',
    sqlitePath: process.env.SQLITE_PATH?.trim() || path.resolve(process.cwd(), 'data', 'krikbuzz.db'),
    databaseUrl,
    redisUrl: process.env.REDIS_URL?.trim() || null,
    enableSimulator: process.env.ENABLE_SIMULATOR !== 'false',
    showDemoMatch: process.env.SHOW_DEMO_MATCH !== 'false',
    pauseSimulatorWhenIdle,
    simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2500)),
    wsMaxPerIp: Math.max(0, Number(process.env.WS_MAX_PER_IP ?? (isProd ? 25 : 100))),
    authRateLimitMax: Math.max(1, Number(process.env.AUTH_RATE_LIMIT_MAX || 20)),
    askRateLimitMax: Math.max(1, Number(process.env.ASK_RATE_LIMIT_MAX || 12)),
    llmProvider,
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    geminiCommentaryMode,
    groqApiKey,
    openrouterApiKey,
    cricketDataApiKey,
    cricketDataPollIntervalMs: Math.max(
      0,
      Number(process.env.CRICKETDATA_POLL_INTERVAL_MS ?? 120_000)
    ),
    googleClientId,
    googleClientSecret,
    googleCallbackUrl,
    adminEmail,
    adminPassword,
    fanEmail,
    fanPassword,
    ...overrides,
  };
}
