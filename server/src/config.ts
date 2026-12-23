import 'dotenv/config';
import os from 'node:os';
import path from 'node:path';

export interface AppConfig {
  port: number;
  instanceId: string;
  jwtSecret: string;
  dbDriver: 'sqlite' | 'postgres';
  sqlitePath: string;
  databaseUrl: string | null;
  redisUrl: string | null;
  enableSimulator: boolean;
  simulatorIntervalMs: number;
  llmProvider: 'gemini' | 'groq' | 'openrouter' | 'local';
  geminiApiKey: string | null;
  geminiModel: string;
  groqApiKey: string | null;
  openrouterApiKey: string | null;
  adminEmail: string;
  adminPassword: string;
  fanEmail: string;
  fanPassword: string;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const databaseUrl = process.env.DATABASE_URL?.trim() || null;
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() || null;
  const groqApiKey = process.env.GROQ_API_KEY?.trim() || null;
  const openrouterApiKey = process.env.OPENROUTER_API_KEY?.trim() || null;

  let llmProvider: AppConfig['llmProvider'] = 'local';
  const requestedProvider = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (requestedProvider === 'gemini' || requestedProvider === 'groq' || requestedProvider === 'openrouter' || requestedProvider === 'local') {
    llmProvider = requestedProvider;
  } else if (geminiApiKey) {
    llmProvider = 'gemini';
  } else if (groqApiKey) {
    llmProvider = 'groq';
  } else if (openrouterApiKey) {
    llmProvider = 'openrouter';
  }

  return {
    port: Number(process.env.PORT || 4000),
    instanceId: process.env.INSTANCE_ID?.trim() || `${os.hostname()}-${process.pid}`,
    jwtSecret: process.env.JWT_SECRET?.trim() || 'krikbuzz-dev-secret-change-in-prod',
    dbDriver: databaseUrl ? 'postgres' : 'sqlite',
    sqlitePath: process.env.SQLITE_PATH?.trim() || path.resolve(process.cwd(), 'data', 'krikbuzz.db'),
    databaseUrl,
    redisUrl: process.env.REDIS_URL?.trim() || null,
    enableSimulator: process.env.ENABLE_SIMULATOR !== 'false',
    simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2500)),
    llmProvider,
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    groqApiKey,
    openrouterApiKey,
    adminEmail: (process.env.ADMIN_EMAIL?.trim() || 'admin@krikbuzz.live').toLowerCase(),
    adminPassword: process.env.ADMIN_PASSWORD?.trim() || 'Admin123!',
    fanEmail: (process.env.FAN_EMAIL?.trim() || 'fan@krikbuzz.live').toLowerCase(),
    fanPassword: process.env.FAN_PASSWORD?.trim() || 'Fan123!',
    ...overrides,
  };
}
