import http from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AppConfig } from '../config.js';
import { MatchStore } from '../db/store.js';
import { isOriginAllowed } from '../middleware/security.js';
import { PubSubBus } from '../pubsub/bus.js';
import { BallRecord, PubSubEvent } from '../types.js';

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  ip: string;
  isReplaying: boolean;
  lastSentSeq: number;
  queue: PubSubEvent[];
  alive: boolean;
}

export function matchChannel(matchId: string): string {
  return `match:${matchId}`;
}

export interface WsHubOptions {
  config?: AppConfig;
  onViewerActivity?: (matchId: string) => void;
}

export class WsHub {
  private wss: WebSocketServer;
  private clientsByMatch = new Map<string, Set<ClientSession>>();
  private connectionsByIp = new Map<string, number>();
  private unsubByMatch = new Map<string, () => Promise<void>>();
  private subPromises = new Map<string, Promise<void>>();
  private heartbeatTimer: NodeJS.Timeout;

  constructor(
    private readonly store: MatchStore,
    private readonly pubsub: PubSubBus,
    private readonly options: WsHubOptions = {}
  ) {
    this.wss = new WebSocketServer({ noServer: true });

    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.clientsByMatch.values()) {
        for (const session of clients) {
          if (!session.alive) {
            session.ws.terminate();
            continue;
          }
          session.alive = false;
          if (session.ws.readyState === WebSocket.OPEN) {
            session.ws.ping();
          }
        }
      }
    }, 30000);
    this.heartbeatTimer.unref();
  }

  private extractIp(req: http.IncomingMessage): string {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  attachToServer(server: http.Server): void {
    server.on('upgrade', (req, socket, head) => {
      const parsed = new URL(req.url || '/', 'http://localhost');
      if (parsed.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      if (
        this.options.config &&
        !isOriginAllowed(req.headers.origin, req.headers.host, this.options.config)
      ) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const ip = this.extractIp(req);
      const maxPerIp = this.options.config?.wsMaxPerIp ?? 0;
      const curCount = this.connectionsByIp.get(ip) ?? 0;
      if (maxPerIp > 0 && curCount >= maxPerIp) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.handleConnection(ws, parsed, ip);
      });
    });
  }

  private async ensureMatchSubscription(matchId: string): Promise<void> {
    if (this.unsubByMatch.has(matchId)) return;
    const inflight = this.subPromises.get(matchId);
    if (inflight) {
      await inflight;
      return;
    }

    const promise = (async () => {
      const unsub = await this.pubsub.subscribe(matchChannel(matchId), (event) => {
        this.dispatchEvent(matchId, event);
      });
      this.unsubByMatch.set(matchId, unsub);
      this.subPromises.delete(matchId);
    })();
    this.subPromises.set(matchId, promise);
    await promise;
  }

  private async handleConnection(ws: WebSocket, parsedUrl: URL, ip: string): Promise<void> {
    const matchId = parsedUrl.searchParams.get('matchId')?.trim() || 'demo';
    const sinceRaw = parsedUrl.searchParams.get('since');
    const hasSince = sinceRaw !== null && sinceRaw !== '';
    const parsedSince = hasSince ? Number(sinceRaw) : null;

    if (hasSince && (!Number.isFinite(parsedSince) || (parsedSince as number) < 0)) {
      ws.send(JSON.stringify({ type: 'error', error: 'Invalid since parameter' }));
      ws.close(1008, 'Invalid since parameter');
      return;
    }

    const match = await this.store.getMatchRecord(matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', error: `Match '${matchId}' not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    this.connectionsByIp.set(ip, (this.connectionsByIp.get(ip) ?? 0) + 1);
    this.options.onViewerActivity?.(matchId);

    const session: ClientSession = {
      ws,
      matchId,
      ip,
      isReplaying: true,
      lastSentSeq: hasSince ? Math.floor(parsedSince as number) : match.lastSeq,
      queue: [],
      alive: true,
    };

    let set = this.clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(matchId, set);
    }
    set.add(session);

    ws.on('pong', () => {
      session.alive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.type === 'ping') {
          this.sendRaw(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore malformed client frames
      }
    });

    ws.on('close', () => {
      const prev = this.connectionsByIp.get(session.ip) ?? 0;
      if (prev <= 1) {
        this.connectionsByIp.delete(session.ip);
      } else {
        this.connectionsByIp.set(session.ip, prev - 1);
      }
      const clients = this.clientsByMatch.get(matchId);
      if (clients) {
        clients.delete(session);
        if (clients.size === 0) {
          this.clientsByMatch.delete(matchId);
          const unsub = this.unsubByMatch.get(matchId);
          if (unsub) {
            this.unsubByMatch.delete(matchId);
            void unsub();
          }
        }
      }
    });

    try {
      // Subscribe to live Pub/Sub BEFORE reading DB snapshot so zero balls are missed in the gap
      await this.ensureMatchSubscription(matchId);

      if (hasSince) {
        const missedBalls = await this.store.getBallsSince(matchId, session.lastSentSeq);
        for (const ball of missedBalls) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (ball.seq > session.lastSentSeq) {
            this.sendRaw(ws, this.formatBallPayload(ball));
            session.lastSentSeq = ball.seq;
          }
        }
      }

      // Drain any live events buffered while replay query ran, deduplicating by seq
      while (session.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const queued = session.queue.shift()!;
        this.deliverToSession(session, queued);
      }

      session.isReplaying = false;
      if (ws.readyState === WebSocket.OPEN) {
        this.sendRaw(
          ws,
          JSON.stringify({
            type: 'sync',
            matchId,
            lastSeq: session.lastSentSeq,
          })
        );
      }
    } catch (err) {
      console.error('[WsHub] Replay failed:', err);
      ws.close(1011, 'Replay failure');
    }
  }

  private formatBallPayload(ball: BallRecord, match?: PubSubEvent extends { type: 'ball'; match: infer M } ? M : unknown): string {
    return JSON.stringify({
      type: 'ball',
      matchId: ball.matchId,
      seq: ball.seq,
      ball,
      ...(match ? { match } : {}),
    });
  }

  private sendRaw(ws: WebSocket, payload: string): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    // Prevent slow mobile clients from exhausting server heap; client will catch up via ?since=<seq>
    if (ws.bufferedAmount > 2 * 1024 * 1024) {
      ws.close(1008, 'Slow consumer backpressure');
      return;
    }
    ws.send(payload);
  }

  private deliverToSession(session: ClientSession, event: PubSubEvent, preSerialized?: string): void {
    if (event.type === 'ball') {
      if (event.ball.seq <= session.lastSentSeq) return;
      session.lastSentSeq = event.ball.seq;
      const payload =
        preSerialized ??
        JSON.stringify({
          type: 'ball',
          matchId: event.matchId,
          seq: event.ball.seq,
          ball: event.ball,
          match: event.match,
        });
      this.sendRaw(session.ws, payload);
      return;
    }

    const payload = preSerialized ?? JSON.stringify(event);
    this.sendRaw(session.ws, payload);
  }

  private dispatchEvent(matchId: string, event: PubSubEvent): void {
    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;

    // Serialize JSON ONCE per match event instead of once per connected fan
    const serialized =
      event.type === 'ball'
        ? JSON.stringify({
            type: 'ball',
            matchId: event.matchId,
            seq: event.ball.seq,
            ball: event.ball,
            match: event.match,
          })
        : JSON.stringify(event);

    for (const session of clients) {
      if (session.ws.readyState !== WebSocket.OPEN) continue;
      if (session.isReplaying) {
        session.queue.push(event);
        continue;
      }
      this.deliverToSession(session, event, serialized);
    }
  }

  async publishEvent(event: PubSubEvent): Promise<void> {
    await this.pubsub.publish(matchChannel(event.matchId), event);
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) return this.clientsByMatch.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.clientsByMatch.values()) total += set.size;
    return total;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    for (const unsub of this.unsubByMatch.values()) {
      await unsub().catch(() => undefined);
    }
    this.unsubByMatch.clear();
    for (const set of this.clientsByMatch.values()) {
      for (const s of set) {
        s.ws.close();
      }
    }
    this.clientsByMatch.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}
