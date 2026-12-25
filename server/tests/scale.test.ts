import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createAppRuntime } from '../src/app.js';
import { SqliteMatchStore } from '../src/db/sqliteStore.js';
import { PubSubBus } from '../src/pubsub/bus.js';
import { PubSubEvent } from '../src/types.js';

class SharedBusMock implements PubSubBus {
  readonly kind = 'redis' as const;
  constructor(private readonly hub: EventEmitter) {}

  async publish(channel: string, event: PubSubEvent): Promise<void> {
    const serialized = JSON.stringify(event);
    queueMicrotask(() => {
      this.hub.emit(channel, serialized);
    });
  }

  async subscribe(
    channel: string,
    handler: (event: PubSubEvent) => void
  ): Promise<() => Promise<void>> {
    const listener = (raw: string) => handler(JSON.parse(raw) as PubSubEvent);
    this.hub.on(channel, listener);
    return async () => {
      this.hub.off(channel, listener);
    };
  }

  async close(): Promise<void> {
    // hub owned by test
  }
}

test('50 concurrent WebSocket clients receive every ball within 1 second', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
  });
  const port = await runtime.start(0);
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=ipl-classic`;

  const CLIENT_COUNT = 50;
  const sockets: WebSocket[] = [];
  const receivedPerClient: number[][] = Array.from({ length: CLIENT_COUNT }, () => []);

  try {
    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          sockets.push(ws);
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type === 'sync') resolve();
            if (msg.type === 'ball') {
              receivedPerClient[idx].push(msg.seq);
            }
          });
          ws.on('error', reject);
        });
      })
    );

    const t0 = Date.now();
    // Simulate 3 deliveries rapidly
    for (let i = 0; i < 3; i++) {
      await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 2 });
    }

    // Wait until all 50 clients receive all 3 balls, asserting latency < 1000ms
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => {
        reject(new Error('Timed out waiting for 50 clients to receive all 3 balls within 1000ms'));
      }, 1000);

      const check = setInterval(() => {
        if (receivedPerClient.every((arr) => arr.length === 3)) {
          clearTimeout(deadline);
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 1000, `Expected fan-out < 1000ms, got ${elapsedMs}ms`);
    for (const seqs of receivedPerClient) {
      assert.deepEqual(seqs, [1, 2, 3]);
    }
  } finally {
    for (const ws of sockets) ws.close();
    await runtime.stop();
  }
});

test('Reconnecting client with since=<seq> receives every missed ball in order before live balls', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
  });
  const port = await runtime.start(0);
  const wsBase = `ws://127.0.0.1:${port}/ws?matchId=ipl-classic`;

  try {
    // Client 1 receives balls 1..3 then disconnects
    const firstSeqs: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws1 = new WebSocket(`${wsBase}&since=0`);
      ws1.on('message', async (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'sync') {
          await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 1 });
          await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 4 });
          await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 0 });
        } else if (msg.type === 'ball') {
          firstSeqs.push(msg.seq);
          if (firstSeqs.length === 3) {
            ws1.close();
            resolve();
          }
        }
      });
      ws1.on('error', reject);
    });
    assert.deepEqual(firstSeqs, [1, 2, 3]);

    // Balls 4, 5, 6 occur while offline
    await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 6 });
    await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 1 });
    await runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 2 });

    // Reconnect with since=3 while immediately simulating live ball 7
    const replayedAndLive: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Replay timeout')), 2000);
      const ws2 = new WebSocket(`${wsBase}&since=3`);
      let sentLive = false;
      ws2.on('open', () => {
        if (!sentLive) {
          sentLive = true;
          void runtime.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 4 });
        }
      });
      ws2.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          replayedAndLive.push(msg.seq);
          if (replayedAndLive.length === 4) {
            clearTimeout(timer);
            ws2.close();
            resolve();
          }
        }
      });
      ws2.on('error', reject);
    });

    // Must contain [4, 5, 6, 7] in strict order with zero duplicates or gaps
    assert.deepEqual(replayedAndLive, [4, 5, 6, 7]);
  } finally {
    await runtime.stop();
  }
});

test('G1 Multi-instance WebSocket scaling fans out balls across two instances via Pub/Sub', async () => {
  const tmpDir = fs.mkdtempSync(path.join(process.cwd(), '.test-tmp-'));
  const dbPath = path.join(tmpDir, 'shared.db');
  const sharedBusEmitter = new EventEmitter();
  sharedBusEmitter.setMaxListeners(100);

  const runtimeA = await createAppRuntime({
    pubsub: new SharedBusMock(sharedBusEmitter),
    config: {
      instanceId: 'api-1',
      sqlitePath: dbPath,
      databaseUrl: null,
      redisUrl: null,
      dbDriver: 'sqlite',
      enableSimulator: false,
      llmProvider: 'local',
      cricketDataApiKey: null,
    },
  });
  const runtimeB = await createAppRuntime({
    pubsub: new SharedBusMock(sharedBusEmitter),
    config: {
      instanceId: 'api-2',
      sqlitePath: dbPath,
      databaseUrl: null,
      redisUrl: null,
      dbDriver: 'sqlite',
      enableSimulator: false,
      llmProvider: 'local',
      cricketDataApiKey: null,
    },
    skipSeed: true,
  });

  const portA = await runtimeA.start(0);
  const portB = await runtimeB.start(0);

  try {
    // Fan connects to Instance B
    const fanOnB = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=ipl-classic`);
    const receivedOnB = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Instance B did not receive ball')), 2000);
      fanOnB.on('message', async (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'sync') {
          // Ball is simulated on Instance A!
          await runtimeA.simulator.simulateSingleBall('ipl-classic', { runsOffBat: 6 });
        } else if (msg.type === 'ball') {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      fanOnB.on('error', reject);
    });

    fanOnB.close();
    assert.equal(receivedOnB.type, 'ball');
    assert.equal(receivedOnB.ball.runsOffBat, 6);
  } finally {
    await runtimeA.stop();
    await runtimeB.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
