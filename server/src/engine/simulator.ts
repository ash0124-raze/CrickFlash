import { ConflictError, MatchStore } from '../db/store.js';
import { AiService } from '../services/aiService.js';
import { WsHub } from '../services/wsHub.js';
import { ExtraType, NewBallInput, WicketType } from '../types.js';

export interface CustomBallOverride {
  runsOffBat?: number;
  extraType?: ExtraType | null;
  extras?: number;
  isWicket?: boolean;
  wicketType?: WicketType | null;
  shot?: string;
}

const SHOTS_BY_OUTCOME: Record<string, string[]> = {
  dot: [
    'solid forward defense',
    'sharp leave outside off',
    'straight back to the bowler',
    'beaten outside the off stump',
    'tapped to short cover',
  ],
  one: [
    'tucked gently to square leg',
    'pushed down to long-on',
    'worked into the mid-wicket gap',
    'dabbed softly to third man',
  ],
  two: [
    'placed neatly through mid-wicket for two',
    'punched deep into the covers for a brace',
    'flicked behind square for a sharp two',
  ],
  three: [
    'timed brilliantly into the deep extra cover gap for three',
    'swept fine and chased down before the rope',
  ],
  four: [
    'crisp cover drive racing to the boundary',
    'authoritative pull shot through mid-wicket',
    'silky late cut past backward point',
    'lofted drive over mid-off',
  ],
  six: [
    'monstrous slog sweep over deep mid-wicket',
    'clean strike straight down the ground',
    'picked up effortlessly over fine leg',
    'inside-out lofted six over extra cover',
  ],
  wicket: [
    'skids through the gate onto the stumps',
    'thick outside edge straight into the cordon',
    'mishit lofted shot caught at deep mid-wicket',
    'trapped plumb in front on the back foot',
  ],
};

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function generateRealisticBallInput(ctx: {
  innings: 1 | 2;
  over: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBefore: number;
  wicketsBefore: number;
  target: number | null;
}, override?: CustomBallOverride): NewBallInput {
  if (override) {
    const extraType = override.extraType ?? null;
    const isLegal = extraType !== 'wide' && extraType !== 'noball';
    const runsOffBat =
      extraType === 'wide' ? 0 : Math.max(0, Math.min(6, override.runsOffBat ?? 0));
    const extras =
      override.extras !== undefined
        ? Math.max(0, override.extras)
        : extraType === 'wide' || extraType === 'noball'
        ? 1
        : 0;
    const isWicket = Boolean(override.isWicket);
    const wicketType = isWicket ? override.wicketType ?? 'caught' : null;
    const key = isWicket
      ? 'wicket'
      : runsOffBat === 6
      ? 'six'
      : runsOffBat === 4
      ? 'four'
      : runsOffBat === 3
      ? 'three'
      : runsOffBat === 2
      ? 'two'
      : runsOffBat === 1
      ? 'one'
      : 'dot';
    return {
      runsOffBat,
      extras,
      extraType,
      isLegal,
      isWicket,
      wicketType,
      dismissedBatter: isWicket ? ctx.striker : null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: override.shot ?? pick(SHOTS_BY_OUTCOME[key]),
    };
  }

  // Weighted T20 delivery distribution (adjusted slightly for chases and wickets)
  const r = Math.random();
  if (r < 0.055 && ctx.wicketsBefore < 10) {
    const wicketTypes: WicketType[] = ['caught', 'bowled', 'lbw', 'caught', 'runout'];
    const wicketType = pick(wicketTypes);
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType,
      dismissedBatter: ctx.striker,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: pick(SHOTS_BY_OUTCOME.wicket),
    };
  }

  if (r < 0.09) {
    // Wide
    return {
      runsOffBat: 0,
      extras: 1,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: 'angled well outside off, called wide',
    };
  }

  if (r < 0.115) {
    // No-ball with optional runs off bat
    const runsOffBat = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return {
      runsOffBat,
      extras: 1,
      extraType: 'noball',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: runsOffBat > 0 ? 'overstepped front foot, dispatched cleanly' : 'overstepped no-ball',
    };
  }

  if (r < 0.39) {
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: pick(SHOTS_BY_OUTCOME.dot),
    };
  }

  if (r < 0.72) {
    return {
      runsOffBat: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: pick(SHOTS_BY_OUTCOME.one),
    };
  }

  if (r < 0.81) {
    return {
      runsOffBat: 2,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: pick(SHOTS_BY_OUTCOME.two),
    };
  }

  if (r < 0.93) {
    return {
      runsOffBat: 4,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      shot: pick(SHOTS_BY_OUTCOME.four),
    };
  }

  return {
    runsOffBat: 6,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: ctx.striker,
    nonStriker: ctx.nonStriker,
    bowler: ctx.bowler,
    shot: pick(SHOTS_BY_OUTCOME.six),
  };
}

export class BallSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private lastActivityAt = Date.now();

  constructor(
    private readonly store: MatchStore,
    private readonly wsHub: WsHub,
    private readonly ai: AiService,
    private readonly intervalMs: number,
    private readonly pauseWhenIdle = false
  ) {}

  notifyActivity(): void {
    this.lastActivityAt = Date.now();
  }

  isIdlePaused(matchId = 'demo'): boolean {
    if (!this.pauseWhenIdle) return false;
    const hasWsViewers = this.wsHub.getConnectedCount(matchId) > 0;
    const hasRecentHttp = Date.now() - this.lastActivityAt < 30_000;
    return !hasWsViewers && !hasRecentHttp;
  }

  startAutoLoop(primaryMatchId: string | null = 'demo'): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.isTicking) return;
      this.isTicking = true;
      void (async () => {
        try {
          const allMatches = await this.store.listMatches();
          const targets = allMatches.filter((m) => {
            if (m.id.startsWith('cd-')) return false;
            if (!m.autoSimulate || m.status !== 'live') return false;
            if (m.id === 'demo' && primaryMatchId === null) return false;
            return !this.isIdlePaused(m.id);
          });
          for (const target of targets) {
            try {
              await this.simulateSingleBall(target.id);
            } catch (err) {
              if (!(err instanceof ConflictError)) {
                console.error(`[BallSimulator] Tick error for ${target.id}:`, err);
              }
            }
          }
        } catch (err) {
          console.error('[BallSimulator] Tick error:', err);
        } finally {
          this.isTicking = false;
        }
      })();
    }, this.intervalMs);
    this.timer.unref();
  }

  stopAutoLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async simulateSingleBall(matchId: string, override?: CustomBallOverride) {
    // Phase 1: Hot path — atomic sequence + scoreboard + prediction scoring + immediate WS fan-out
    const result = await this.store.appendBallAtomic(matchId, (ctx) =>
      generateRealisticBallInput(ctx, override)
    );

    if (result.cycleResetTo !== null) {
      await this.wsHub.publishEvent({
        type: 'cycle_reset',
        matchId,
        cycle: result.cycleResetTo,
        match: result.match,
      });
    }

    await this.wsHub.publishEvent({
      type: 'ball',
      matchId,
      ball: result.ball,
      match: result.match,
    });

    if (result.scoredOver && result.scoredOver.predictionsScored > 0) {
      const leaderboard = await this.store.getLeaderboard(matchId);
      await this.wsHub.publishEvent({
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    }

    // Phase 2: Non-blocking async AI enrichment (never delays the <1s live ball feed!)
    void this.enrichBallCommentaryAsync(matchId, result.ball);

    if (result.inningsCompleted) {
      void this.generateInningsSummaryAsync(
        matchId,
        result.inningsCompleted.cycle,
        result.inningsCompleted.innings
      );
    }

    return result;
  }

  private async enrichBallCommentaryAsync(matchId: string, ball: Parameters<AiService['generateBallCommentary']>[0]): Promise<void> {
    try {
      const commentary = await this.ai.generateBallCommentary(ball);
      await this.store.updateBallCommentary(matchId, ball.seq, commentary);
      await this.wsHub.publishEvent({
        type: 'commentary',
        matchId,
        seq: ball.seq,
        cycle: ball.cycle,
        commentary,
      });
    } catch (err) {
      console.error('[BallSimulator] Async commentary failed:', err);
    }
  }

  private async generateInningsSummaryAsync(
    matchId: string,
    cycle: number,
    innings: 1 | 2
  ): Promise<void> {
    try {
      const factSheet = await this.store.getMatchFactSheet(matchId);
      if (!factSheet) return;
      const generated = await this.ai.generateInningsSummary(factSheet, innings);
      const saved = await this.store.saveInningsSummary({
        matchId,
        cycle,
        innings,
        summaryText: generated.summaryText,
        highlights: generated.highlights,
      });
      await this.wsHub.publishEvent({
        type: 'innings_summary',
        matchId,
        summary: saved,
      });
    } catch (err) {
      console.error('[BallSimulator] Async innings summary failed:', err);
    }
  }
}
