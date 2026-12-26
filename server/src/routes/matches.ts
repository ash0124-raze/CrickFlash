import crypto from 'node:crypto';
import { Router } from 'express';
import { AppConfig } from '../config.js';
import { ConflictError, MatchStore, NotFoundError, ValidationError } from '../db/store.js';
import { toMatchSummary } from '../engine/cricket.js';
import { BallSimulator, CustomBallOverride } from '../engine/simulator.js';
import { AiService } from '../services/aiService.js';
import { AuthService } from '../services/authService.js';
import { CricketDataSyncService } from '../services/cricketDataSync.js';
import { RateLimiter } from '../services/rateLimiter.js';
import { WsHub } from '../services/wsHub.js';
import { CustomTeamRosters, PredictionBucket } from '../types.js';

const VALID_BUCKETS = new Set<PredictionBucket>(['0-5', '6-10', '11+']);

function paramId(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
}

function deriveShortCode(teamName: string, provided?: unknown): string {
  if (typeof provided === 'string') {
    const cleaned = provided.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
    if (cleaned.length >= 2) return cleaned;
  }
  const words = teamName
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 4);
  }
  const single = words[0] ?? 'TM';
  return single.toUpperCase().slice(0, 3);
}

function slugPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12) || 'team';
}

function parsePlayerNames(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((v) => (typeof v === 'string' ? v : ''))
    : typeof raw === 'string'
    ? raw.split(/[,\n]+/)
    : [];
  return items
    .map((s) => s.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 15);
}

export function createMatchesRouter(deps: {
  store: MatchStore;
  auth: AuthService;
  ai: AiService;
  wsHub: WsHub;
  simulator: BallSimulator;
  rateLimiter: RateLimiter;
  config: AppConfig;
  cricketDataSync: CricketDataSyncService;
}): Router {
  const { store, auth, ai, wsHub, simulator, rateLimiter, config, cricketDataSync } = deps;
  const router = Router();

  router.get('/live-feed/status', auth.requireAdmin, (_req, res) => {
    res.json({ liveFeed: cricketDataSync.getStatus() });
  });

  router.post('/live-feed/sync', auth.requireAdmin, async (_req, res) => {
    if (!cricketDataSync.isEnabled()) {
      res.status(400).json({
        error: 'CRICKETDATA_API_KEY is not configured in server environment variables',
      });
      return;
    }
    try {
      const result = await cricketDataSync.syncNow();
      res.json({ ...result, liveFeed: cricketDataSync.getStatus() });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'CricketData.org sync failed',
        liveFeed: cricketDataSync.getStatus(),
      });
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      simulator.notifyActivity();
      cricketDataSync.triggerIfStale();
      const details = await store.listMatches();
      const visible = config.showDemoMatch
        ? details
        : details.filter((m) => m.id !== 'demo');
      const liveFeedStatus = cricketDataSync.getStatus();
      res.json({
        matches: visible.map(toMatchSummary),
        cricketDataEnabled: liveFeedStatus.enabled,
        liveFeedLastSyncAt: liveFeedStatus.lastSyncAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', auth.requireAdmin, async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        teamA?: unknown;
        teamB?: unknown;
        teamAShort?: unknown;
        teamBShort?: unknown;
        title?: unknown;
        venue?: unknown;
        oversLimit?: unknown;
        battingFirst?: unknown;
        autoSimulate?: unknown;
        loopForever?: unknown;
        teamABatters?: unknown;
        teamABowlers?: unknown;
        teamBBatters?: unknown;
        teamBBowlers?: unknown;
      };

      const teamA = typeof body.teamA === 'string' ? body.teamA.trim() : '';
      const teamB = typeof body.teamB === 'string' ? body.teamB.trim() : '';

      if (teamA.length < 2 || teamA.length > 60) {
        res.status(400).json({ error: 'Team A name must be between 2 and 60 characters' });
        return;
      }
      if (teamB.length < 2 || teamB.length > 60) {
        res.status(400).json({ error: 'Team B name must be between 2 and 60 characters' });
        return;
      }
      if (teamA.toLowerCase() === teamB.toLowerCase()) {
        res.status(400).json({ error: 'Team A and Team B must have different names' });
        return;
      }

      const teamAShort = deriveShortCode(teamA, body.teamAShort);
      const teamBShort = deriveShortCode(teamB, body.teamBShort);
      const titleRaw = typeof body.title === 'string' ? body.title.trim() : '';
      const title = (titleRaw || `${teamA} vs ${teamB}`).slice(0, 120);
      const venueRaw = typeof body.venue === 'string' ? body.venue.trim() : '';
      const venue = (venueRaw || 'Local Cricket Ground').slice(0, 100);

      const oversLimit =
        body.oversLimit === undefined ? 20 : Math.floor(Number(body.oversLimit));
      if (!Number.isInteger(oversLimit) || oversLimit < 1 || oversLimit > 50) {
        res.status(400).json({ error: 'Overs per innings must be an integer between 1 and 50' });
        return;
      }

      const battingFirst = body.battingFirst === 'teamB' ? 'teamB' : 'teamA';
      const innings1Team = battingFirst === 'teamB' ? teamB : teamA;
      const innings2Team = innings1Team === teamA ? teamB : teamA;

      const aBatters = parsePlayerNames(body.teamABatters);
      const aBowlers = parsePlayerNames(body.teamABowlers);
      const bBatters = parsePlayerNames(body.teamBBatters);
      const bBowlers = parsePlayerNames(body.teamBBowlers);

      const customRosters: CustomTeamRosters | null =
        aBatters.length > 0 || aBowlers.length > 0 || bBatters.length > 0 || bBowlers.length > 0
          ? {
              [teamA]: { batters: aBatters, bowlers: aBowlers },
              [teamB]: { batters: bBatters, bowlers: bBowlers },
            }
          : null;

      const id = `local-${slugPart(teamAShort)}-${slugPart(teamBShort)}-${crypto
        .randomBytes(3)
        .toString('hex')}`;

      const created = await store.createMatch({
        id,
        title,
        teamA,
        teamB,
        teamAShort,
        teamBShort,
        venue,
        oversLimit,
        status: 'live',
        currentInnings: 1,
        battingTeam: innings1Team,
        bowlingTeam: innings2Team,
        innings1Team,
        innings2Team,
        autoSimulate: Boolean(body.autoSimulate),
        loopForever: Boolean(body.loopForever),
        winner: null,
        resultText: null,
        customRosters,
      });

      res.status(201).json({ match: created });
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      simulator.notifyActivity();
      const detail = await store.getMatchDetail(paramId(req.params.id));
      if (!detail) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      res.json({ match: detail });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const sinceRaw = req.query.since;
      let since = 0;
      if (sinceRaw !== undefined && sinceRaw !== '') {
        since = Number(sinceRaw);
        if (!Number.isFinite(since)) {
          res.status(400).json({ error: 'Invalid since query parameter' });
          return;
        }
      }
      const balls = await store.getBallsSince(paramId(req.params.id), Math.floor(since));
      res.json({ balls });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/predictions', auth.requireAuth, async (req, res, next) => {
    try {
      const predictions = await store.getUserPredictions(paramId(req.params.id), req.user!.id);
      res.json({ predictions });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/:id/predictions', auth.requireAuth, async (req, res, next) => {
    try {
      const matchId = paramId(req.params.id);
      const { innings, over, bucket } = (req.body ?? {}) as {
        innings?: unknown;
        over?: unknown;
        bucket?: unknown;
      };

      const inningsNum = Number(innings);
      const overNum = Number(over);

      if (inningsNum !== 1 && inningsNum !== 2) {
        res.status(400).json({ error: 'innings must be 1 or 2' });
        return;
      }
      if (!Number.isInteger(overNum) || overNum < 1) {
        res.status(400).json({ error: 'over must be a positive integer' });
        return;
      }
      if (typeof bucket !== 'string' || !VALID_BUCKETS.has(bucket as PredictionBucket)) {
        res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", or "11+"' });
        return;
      }

      const prediction = await store.createPrediction({
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        innings: inningsNum as 1 | 2,
        over: overNum,
        bucket: bucket as PredictionBucket,
      });

      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof ValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const leaderboard = await store.getLeaderboard(paramId(req.params.id));
      res.json({ leaderboard });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const messages = await store.getRecentChatMessages(paramId(req.params.id), 50);
      res.json({ messages });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/:id/chat', auth.requireAuth, async (req, res, next) => {
    try {
      const matchId = paramId(req.params.id);
      const match = await store.getMatchRecord(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const { text } = (req.body ?? {}) as { text?: unknown };
      if (typeof text !== 'string' || text.trim().length === 0) {
        res.status(400).json({ error: 'Chat text must be a non-empty string' });
        return;
      }
      const trimmed = text.trim();
      if (trimmed.length > 500) {
        res.status(400).json({ error: 'Chat message exceeds 500 character limit' });
        return;
      }

      // 1. Cheap O(1) sliding-window rate limit checks BEFORE AI moderation (5 accepted msgs / 10s, plus spam burst guard)
      const spamGuard = await rateLimiter.consume(`chat-burst:${matchId}:${req.user!.id}`, 12, 10_000);
      if (!spamGuard.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(spamGuard.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Rate limit exceeded: too many chat attempts',
          retryAfterMs: spamGuard.retryAfterMs,
        });
        return;
      }

      const rl = await rateLimiter.check(`chat:${matchId}:${req.user!.id}`, 5, 10_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Rate limit exceeded: maximum 5 chat messages per 10 seconds',
          retryAfterMs: rl.retryAfterMs,
        });
        return;
      }

      // 2. AI Moderation check -> HTTP 422 on abusive content (does not burn valid message slot)
      const mod = await ai.moderateChatMessage(trimmed);
      if (!mod.allowed) {
        res.status(422).json({
          error: mod.reason || 'Message blocked by AI moderation',
          reason: mod.reason || 'Abusive or inappropriate content detected',
        });
        return;
      }

      // Record accepted message into the 5-per-10s sliding window
      await rateLimiter.record(`chat:${matchId}:${req.user!.id}`, 10_000);

      const message = await store.insertChatMessage({
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        text: trimmed,
      });

      await wsHub.publishEvent({
        type: 'chat',
        matchId,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/:id/ask', auth.optionalAuth, async (req, res, next) => {
    try {
      const actorKey = req.user?.id || req.ip || req.socket?.remoteAddress || 'unknown';
      const rl = await rateLimiter.consume(`ask:${actorKey}`, config.askRateLimitMax, 60_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Too many Ask AI questions. Please wait a moment before asking again.',
          retryAfterMs: rl.retryAfterMs,
        });
        return;
      }

      const matchId = paramId(req.params.id);
      const { question } = (req.body ?? {}) as { question?: unknown };
      if (typeof question !== 'string' || question.trim().length === 0) {
        res.status(400).json({ error: 'question must be a non-empty string' });
        return;
      }
      if (question.trim().length > 400) {
        res.status(400).json({ error: 'question must be under 400 characters' });
        return;
      }

      const factSheet = await store.getMatchFactSheet(matchId);
      if (!factSheet) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const result = await ai.answerMatchQuestion(question, factSheet);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/simulate', auth.requireAdmin, async (req, res, next) => {
    try {
      const matchId = paramId(req.params.id);
      const body = (req.body ?? {}) as {
        action?: string;
        count?: number;
        runsOffBat?: number;
        extraType?: CustomBallOverride['extraType'];
        extras?: number;
        isWicket?: boolean;
        wicketType?: CustomBallOverride['wicketType'];
        shot?: string;
      };

      if (body.action === 'pause') {
        const match = await store.setMatchAutoSimulate(matchId, false);
        res.json({ balls: [], match });
        return;
      }
      if (body.action === 'resume') {
        const match = await store.setMatchAutoSimulate(matchId, true);
        res.json({ balls: [], match });
        return;
      }
      if (body.action === 'reset') {
        const match = await store.resetMatchCycle(matchId);
        await wsHub.publishEvent({
          type: 'cycle_reset',
          matchId,
          cycle: match.currentCycle,
          match,
        });
        res.json({ balls: [], match });
        return;
      }

      if (body.action === 'over') {
        const detail = await store.getMatchDetail(matchId);
        if (!detail) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }
        const remainingInOver = 6 - (detail.legalBalls % 6);
        const simulatedBalls = [];
        let latestMatch = detail;
        for (let i = 0; i < remainingInOver; i++) {
          const r = await simulator.simulateSingleBall(matchId);
          simulatedBalls.push(r.ball);
          latestMatch = r.match;
          if (r.inningsCompleted || (r.match.status === 'completed' && !r.match.loopForever)) {
            break;
          }
        }
        res.json({ balls: simulatedBalls, match: latestMatch });
        return;
      }

      const hasOverride =
        body.runsOffBat !== undefined ||
        body.extraType !== undefined ||
        body.extras !== undefined ||
        body.isWicket !== undefined ||
        body.wicketType !== undefined ||
        body.shot !== undefined;

      const count = hasOverride
        ? 1
        : Math.max(1, Math.min(30, Math.floor(Number(body.count ?? 1))));

      const override: CustomBallOverride | undefined = hasOverride
        ? {
            runsOffBat: body.runsOffBat,
            extraType: body.extraType,
            extras: body.extras,
            isWicket: body.isWicket,
            wicketType: body.wicketType,
            shot: body.shot,
          }
        : undefined;

      const simulatedBalls = [];
      let latestMatch = null;
      for (let i = 0; i < count; i++) {
        const r = await simulator.simulateSingleBall(matchId, override);
        simulatedBalls.push(r.ball);
        latestMatch = r.match;
        if (r.match.status === 'completed' && !r.match.loopForever) break;
      }

      res.json({ balls: simulatedBalls, match: latestMatch });
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  return router;
}
