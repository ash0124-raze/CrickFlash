import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { PubSubEvent } from '../types.js';

export interface PubSubBus {
  readonly kind: 'local' | 'redis';
  publish(channel: string, event: PubSubEvent): Promise<void>;
  subscribe(channel: string, handler: (event: PubSubEvent) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

export class LocalPubSubBus implements PubSubBus {
  readonly kind = 'local' as const;
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(1000);
  }

  async publish(channel: string, event: PubSubEvent): Promise<void> {
    // Emit asynchronously on next microtask/tick to mirror real network pub/sub behavior
    queueMicrotask(() => {
      this.emitter.emit(channel, event);
    });
  }

  async subscribe(
    channel: string,
    handler: (event: PubSubEvent) => void
  ): Promise<() => Promise<void>> {
    this.emitter.on(channel, handler);
    return async () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export class RedisPubSubBus implements PubSubBus {
  readonly kind = 'redis' as const;
  private pub: Redis;
  private sub: Redis;
  private handlers = new Map<string, Set<(event: PubSubEvent) => void>>();

  constructor(redisUrl: string) {
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

    this.sub.on('message', (channel: string, raw: string) => {
      const set = this.handlers.get(channel);
      if (!set || set.size === 0) return;
      try {
        const parsed = JSON.parse(raw) as PubSubEvent;
        for (const fn of set) {
          fn(parsed);
        }
      } catch (err) {
        console.error('[RedisPubSubBus] Failed to parse message:', err);
      }
    });
  }

  async publish(channel: string, event: PubSubEvent): Promise<void> {
    await this.pub.publish(channel, JSON.stringify(event));
  }

  async subscribe(
    channel: string,
    handler: (event: PubSubEvent) => void
  ): Promise<() => Promise<void>> {
    let set = this.handlers.get(channel);
    const isFirst = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(handler);
    if (isFirst) {
      await this.sub.subscribe(channel);
    }

    return async () => {
      const current = this.handlers.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(channel);
        await this.sub.unsubscribe(channel);
      }
    };
  }

  async close(): Promise<void> {
    await Promise.all([this.pub.quit(), this.sub.quit()]);
  }
}
