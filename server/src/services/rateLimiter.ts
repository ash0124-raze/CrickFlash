import crypto from 'node:crypto';
import { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface RateLimiter {
  consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult>;
  check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult>;
  record(key: string, windowMs: number): Promise<void>;
  close(): Promise<void>;
}

export class MemoryRateLimiter implements RateLimiter {
  private buckets = new Map<string, number[]>();

  private prune(key: string, windowMs: number): { now: number; active: number[] } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);
    this.buckets.set(key, active);
    return { now, active };
  }

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const { now, active } = this.prune(key, windowMs);
    if (active.length >= maxRequests) {
      const oldest = active[0] ?? now;
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(100, oldest + windowMs - now),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterMs: 0,
    };
  }

  async record(key: string, windowMs: number): Promise<void> {
    const { now, active } = this.prune(key, windowMs);
    active.push(now);
    this.buckets.set(key, active);
  }

  async consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const { now, active } = this.prune(key, windowMs);
    if (active.length >= maxRequests) {
      const oldest = active[0] ?? now;
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(100, oldest + windowMs - now),
      };
    }
    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterMs: 0,
    };
  }

  async close(): Promise<void> {
    this.buckets.clear();
  }
}

const LUA_SLIDING_CONSUME = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfter = math.max(100, (oldestScore + window) - now)
  return {0, 0, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, 0}
`;

const LUA_SLIDING_CHECK = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfter = math.max(100, (oldestScore + window) - now)
  return {0, 0, retryAfter}
end
return {1, limit - count, 0}
`;

export class RedisRateLimiter implements RateLimiter {
  private redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  }

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const res = (await this.redis.eval(
      LUA_SLIDING_CHECK,
      1,
      `rl:${key}`,
      now,
      windowMs,
      maxRequests
    )) as [number, number, number];
    return {
      allowed: Number(res[0]) === 1,
      remaining: Number(res[1]),
      retryAfterMs: Number(res[2]),
    };
  }

  async record(key: string, windowMs: number): Promise<void> {
    const now = Date.now();
    const member = `${now}-${crypto.randomUUID()}`;
    await this.redis
      .multi()
      .zadd(`rl:${key}`, now, member)
      .pexpire(`rl:${key}`, windowMs)
      .exec();
  }

  async consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const member = `${now}-${crypto.randomUUID()}`;
    const res = (await this.redis.eval(
      LUA_SLIDING_CONSUME,
      1,
      `rl:${key}`,
      now,
      windowMs,
      maxRequests,
      member
    )) as [number, number, number];
    return {
      allowed: Number(res[0]) === 1,
      remaining: Number(res[1]),
      retryAfterMs: Number(res[2]),
    };
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
