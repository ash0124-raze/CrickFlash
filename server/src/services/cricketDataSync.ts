import { AppConfig } from '../config.js';
import { MatchStore } from '../db/store.js';
import { computeRunRate, formatOvers } from '../engine/cricket.js';
import { ExternalInningsScore, ExternalScoreData } from '../types.js';
import { AiService } from './aiService.js';
import { WsHub } from './wsHub.js';

interface CricApiScoreEntry {
  r?: number;
  w?: number;
  o?: number;
  inning?: string;
}

interface CricApiMatchItem {
  id: string;
  name?: string;
  matchType?: string;
  status?: string;
  venue?: string;
  teams?: string[];
  teamInfo?: Array<{ name?: string; shortname?: string }>;
  score?: CricApiScoreEntry[];
  matchStarted?: boolean;
  matchEnded?: boolean;
}

interface CricApiResponse {
  status?: string;
  data?: CricApiMatchItem[];
  info?: { hitsToday?: number; hitsLimit?: number; totalRows?: number; offsetRows?: number };
  reason?: string;
}

interface SnapshotTracker {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
}

function oversDecimalToLegalBalls(oversVal: number | undefined): number {
  if (!oversVal || !Number.isFinite(oversVal) || oversVal < 0) return 0;
  const wholeOvers = Math.floor(oversVal);
  const decimalPart = Math.round((oversVal - wholeOvers) * 10);
  return wholeOvers * 6 + Math.min(5, Math.max(0, decimalPart));
}

function inferOversLimit(matchType?: string): number {
  const t = (matchType || '').toLowerCase();
  if (t.includes('odi') || t.includes('list')) return 50;
  if (t.includes('test')) return 90;
  return 20;
}

function detectTeamInInning(
  inningName: string | undefined,
  teamA: string,
  teamB: string,
  shortA: string,
  shortB: string,
  fallback: string
): string {
  const raw = (inningName || '').toLowerCase();
  if (!raw) return fallback;
  if (raw.includes(teamB.toLowerCase())) return teamB;
  if (raw.includes(teamA.toLowerCase())) return teamA;
  if (shortB.length >= 2 && new RegExp(`\\b${shortB.toLowerCase()}\\b`).test(raw)) return teamB;
  if (shortA.length >= 2 && new RegExp(`\\b${shortA.toLowerCase()}\\b`).test(raw)) return teamA;
  return fallback;
}

function toExternalInningsScore(entry: CricApiScoreEntry, battingTeam: string): ExternalInningsScore {
  const runs = Math.max(0, Math.round(Number(entry.r ?? 0)));
  const wickets = Math.min(10, Math.max(0, Math.round(Number(entry.w ?? 0))));
  const legalBalls = oversDecimalToLegalBalls(entry.o);
  return {
    battingTeam,
    runs,
    wickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
  };
}

export class CricketDataSyncService {
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;
  private lastSyncAt: string | null = null;
  private lastError: string | null = null;
  private hitsToday = 0;
  private hitsLimit = 100;
  private syncedMatchIds = new Set<string>();
  private lastSnapshots = new Map<string, SnapshotTracker>();
  private missingCounts = new Map<string, number>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: MatchStore,
    private readonly wsHub: WsHub,
    private readonly ai: AiService
  ) {}

  isEnabled(): boolean {
    return Boolean(this.config.cricketDataApiKey);
  }

  getStatus() {
    return {
      enabled: this.isEnabled(),
      hitsToday: this.hitsToday,
      hitsLimit: this.hitsLimit,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      syncedMatches: Array.from(this.syncedMatchIds),
      pollIntervalMs: this.config.cricketDataPollIntervalMs,
    };
  }

  startAutoPolling(): void {
    if (!this.isEnabled() || this.config.cricketDataPollIntervalMs <= 0 || this.timer) return;

    // Kick off an immediate startup sync so real matches are ready on boot
    void this.syncNow().catch((err) => {
      console.error('[CricketDataSync] Initial startup sync failed:', err);
    });

    this.timer = setInterval(() => {
      // Only poll automatically if someone is actually watching & we haven't neared the 100/day free cap
      if (this.wsHub.getConnectedCount() === 0) return;
      if (this.hitsToday >= Math.max(10, this.hitsLimit - 5)) return;
      void this.syncNow().catch((err) => {
        console.error('[CricketDataSync] Poll failed:', err);
      });
    }, this.config.cricketDataPollIntervalMs);
    this.timer.unref();
  }

  triggerIfStale(): void {
    if (!this.isEnabled() || this.config.cricketDataPollIntervalMs <= 0 || this.syncing) return;
    if (this.hitsToday >= Math.max(10, this.hitsLimit - 5)) return;
    const lastMs = this.lastSyncAt ? Date.parse(this.lastSyncAt) : 0;
    if (!lastMs || Date.now() - lastMs >= this.config.cricketDataPollIntervalMs) {
      void this.syncNow().catch((err) => {
        console.error('[CricketDataSync] On-viewer stale sync failed:', err);
      });
    }
  }

  stopAutoPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async fetchCurrentMatchesPage(offset: number): Promise<{ items: CricApiMatchItem[]; totalRows: number }> {
    const url = `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(
      this.config.cricketDataApiKey!
    )}&offset=${offset}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal }).finally(() =>
      clearTimeout(timeout)
    );
    if (!res.ok) {
      throw new Error(`CricketData HTTP ${res.status}`);
    }
    const payload = (await res.json()) as CricApiResponse;
    if (payload.info) {
      this.hitsToday = Number(payload.info.hitsToday ?? this.hitsToday);
      this.hitsLimit = Number(payload.info.hitsLimit ?? this.hitsLimit);
    }
    if (payload.status !== 'success' || !Array.isArray(payload.data)) {
      const rawReason = payload.reason || 'CricketData API returned non-success status';
      if (/invalid.*key|apikey/i.test(rawReason)) {
        const key = this.config.cricketDataApiKey || '';
        const notes: string[] = [`loaded ${key.length} chars`];
        if (key.startsWith('AIza')) {
          notes.push('starts with AIza (looks like a Gemini key instead of CricketData UUID)');
        }
        if (/apikey=/i.test(key)) {
          notes.push('remove "apikey=" prefix from the value');
        }
        if (/[\s#]/.test(key)) {
          notes.push('contains whitespace or # comment');
        }
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
          notes.push('valid UUID format, so api.cricapi.com itself rejected this key — check dashboard at cricketdata.org');
        }
        throw new Error(
          `${rawReason} (${notes.join('; ')}) — check CRICKETDATA_API_KEY in .env (no quotes/spaces) and restart the server after saving.`
        );
      }
      throw new Error(rawReason);
    }
    return {
      items: payload.data,
      totalRows: Number(payload.info?.totalRows ?? payload.data.length),
    };
  }

  async syncNow(): Promise<{ synced: number; hitsToday: number; hitsLimit: number }> {
    if (!this.config.cricketDataApiKey) {
      throw new Error('CRICKETDATA_API_KEY is not configured');
    }
    if (this.syncing) {
      return {
        synced: this.syncedMatchIds.size,
        hitsToday: this.hitsToday,
        hitsLimit: this.hitsLimit,
      };
    }

    this.syncing = true;
    try {
      const existingMatches = await this.store.listMatches();
      const trackedLiveMatches = existingMatches.filter(
        (m) => m.id.startsWith('cd-') && m.status === 'live'
      );
      const trackedLiveIds = new Set(trackedLiveMatches.map((m) => m.id));

      const page0 = await this.fetchCurrentMatchesPage(0);
      const collected = [...page0.items];

      const hasAnyLive = () =>
        collected.some(
          (m) => m.matchStarted && !m.matchEnded && Array.isArray(m.teams) && m.teams.length >= 2
        );
      const hasMissingTracked = () =>
        Array.from(trackedLiveIds).some(
          (tid) => !collected.some((m) => `cd-${m.id.slice(0, 8)}` === tid)
        );

      // CricAPI pages 25 matches per request and does not guarantee live matches sit on offset=0.
      // Paginate further when no live match is on page 0 OR a previously tracked live match moved pages.
      let offset = 25;
      while (
        (!hasAnyLive() || hasMissingTracked()) &&
        collected.length < page0.totalRows &&
        offset <= 50 &&
        this.hitsToday < Math.max(10, this.hitsLimit - 5)
      ) {
        const nextPage = await this.fetchCurrentMatchesPage(offset);
        if (nextPage.items.length === 0) break;
        collected.push(...nextPage.items);
        if (hasAnyLive() && !hasMissingTracked()) {
          break;
        }
        offset += 25;
      }

      const deduped = Array.from(new Map(collected.map((m) => [m.id, m])).values());
      const seenExternalIds = new Set(deduped.map((m) => `cd-${m.id.slice(0, 8)}`));

      const validStarted = deduped.filter(
        (m) => m.matchStarted && Array.isArray(m.teams) && m.teams.length >= 2
      );
      const liveOnes = validStarted.filter((m) => !m.matchEnded);
      const endedOnes = validStarted.filter((m) => Boolean(m.matchEnded));

      // Always keep any previously tracked live matches that just finished, plus up to 8 live
      // matches (and up to 2 recent results when few live matches exist).
      const finishedTracked = endedOnes.filter((m) =>
        trackedLiveIds.has(`cd-${m.id.slice(0, 8)}`)
      );
      const recentEnded =
        liveOnes.length >= 2
          ? []
          : endedOnes
              .filter((m) => !trackedLiveIds.has(`cd-${m.id.slice(0, 8)}`))
              .slice(0, 2);

      const selectedMap = new Map<string, CricApiMatchItem>();
      for (const item of [...liveOnes.slice(0, 8), ...finishedTracked, ...recentEnded]) {
        selectedMap.set(item.id, item);
      }
      const selected = Array.from(selectedMap.values());

      for (const item of selected) {
        this.missingCounts.delete(`cd-${item.id.slice(0, 8)}`);
        await this.ingestMatch(item);
      }

      // If all CricAPI pages were checked and a previously live cd-* match disappeared across
      // consecutive syncs, mark it completed so viewers are never left stranded on a stale feed.
      const scannedAllPages = page0.totalRows > 0 && collected.length >= page0.totalRows;
      for (const tracked of trackedLiveMatches) {
        if (seenExternalIds.has(tracked.id)) {
          this.missingCounts.delete(tracked.id);
          continue;
        }
        if (!scannedAllPages) continue;
        const misses = (this.missingCounts.get(tracked.id) ?? 0) + 1;
        this.missingCounts.set(tracked.id, misses);
        if (misses >= 2) {
          const rec = await this.store.getMatchRecord(tracked.id);
          if (rec && rec.status === 'live') {
            const finalText = rec.resultText || 'Match concluded';
            await this.store.upsertExternalMatch({
              ...rec,
              status: 'completed',
              winner: rec.winner || finalText,
              resultText: finalText,
            });
            const updatedDetail = await this.store.getMatchDetail(tracked.id);
            if (updatedDetail) {
              await this.wsHub.publishEvent({
                type: 'match_update',
                matchId: tracked.id,
                match: updatedDetail,
              });
            }
          }
          this.missingCounts.delete(tracked.id);
        }
      }

      this.lastSyncAt = new Date().toISOString();
      this.lastError = null;
      return {
        synced: selected.length,
        hitsToday: this.hitsToday,
        hitsLimit: this.hitsLimit,
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Sync failed';
      throw err;
    } finally {
      this.syncing = false;
    }
  }

  private async ingestMatch(item: CricApiMatchItem): Promise<void> {
    const matchId = `cd-${item.id.slice(0, 8)}`;
    const teamA = item.teams?.[0] || 'Team A';
    const teamB = item.teams?.[1] || 'Team B';
    const shortA =
      item.teamInfo?.find((t) => t.name === teamA)?.shortname || teamA.slice(0, 3).toUpperCase();
    const shortB =
      item.teamInfo?.find((t) => t.name === teamB)?.shortname || teamB.slice(0, 3).toUpperCase();

    const scores = Array.isArray(item.score) ? item.score : [];
    const activeInnings: 1 | 2 = scores.length >= 2 ? 2 : 1;
    const innings1Team = detectTeamInInning(scores[0]?.inning, teamA, teamB, shortA, shortB, teamA);
    const innings2Team = innings1Team === teamA ? teamB : teamA;
    const battingTeam =
      activeInnings === 2
        ? detectTeamInInning(scores[1]?.inning, teamA, teamB, shortA, shortB, innings2Team)
        : innings1Team;
    const bowlingTeam = battingTeam === teamA ? teamB : teamA;
    const battingShort = battingTeam === teamA ? shortA : shortB;
    const bowlingShort = bowlingTeam === teamA ? shortA : shortB;

    const innings1Score = scores[0] ? toExternalInningsScore(scores[0], innings1Team) : null;
    const innings2Score = scores[1] ? toExternalInningsScore(scores[1], innings2Team) : null;
    const externalScore: ExternalScoreData = {
      statusText: item.status || null,
      innings1: innings1Score,
      innings2: innings2Score,
      updatedAt: new Date().toISOString(),
    };

    const status: 'live' | 'completed' = item.matchEnded ? 'completed' : 'live';
    const existingRecord = await this.store.getMatchRecord(matchId);

    const prevMem = this.lastSnapshots.get(matchId);
    const persistedActive =
      existingRecord?.externalScore &&
      (activeInnings === 2
        ? existingRecord.externalScore.innings2
        : existingRecord.externalScore.innings1);
    const baseRuns =
      prevMem && prevMem.innings === activeInnings
        ? prevMem.runs
        : persistedActive?.runs ?? 0;
    const baseWickets =
      prevMem && prevMem.innings === activeInnings
        ? prevMem.wickets
        : persistedActive?.wickets ?? 0;
    const baseBalls =
      prevMem && prevMem.innings === activeInnings
        ? prevMem.legalBalls
        : persistedActive?.legalBalls ?? 0;

    await this.store.upsertExternalMatch({
      id: matchId,
      title: item.name || `${teamA} vs ${teamB}`,
      teamA,
      teamB,
      teamAShort: shortA,
      teamBShort: shortB,
      venue: item.venue || 'International Venue',
      oversLimit: inferOversLimit(item.matchType),
      status,
      currentInnings: activeInnings,
      battingTeam,
      bowlingTeam,
      innings1Team,
      innings2Team,
      autoSimulate: false,
      loopForever: false,
      winner: item.matchEnded ? item.status || null : null,
      resultText: item.status || null,
      externalScore,
    });
    this.syncedMatchIds.add(matchId);

    const metadataChanged =
      !existingRecord ||
      existingRecord.status !== status ||
      existingRecord.currentInnings !== activeInnings ||
      existingRecord.resultText !== (item.status || null) ||
      existingRecord.winner !== (item.matchEnded ? item.status || null : null);

    const activeExt = activeInnings === 2 ? innings2Score : innings1Score;
    if (!activeExt) {
      if (metadataChanged) {
        const updated = await this.store.getMatchDetail(matchId);
        if (updated) {
          await this.wsHub.publishEvent({
            type: 'match_update',
            matchId,
            match: updated,
          });
        }
      }
      return;
    }

    const targetRuns = activeExt.runs;
    const targetWickets = activeExt.wickets;
    const targetLegalBalls = activeExt.legalBalls;

    const deltaRuns = Math.max(0, targetRuns - baseRuns);
    const deltaWickets = Math.max(0, targetWickets - baseWickets);
    const deltaBalls = Math.max(0, targetLegalBalls - baseBalls);

    const hasPreviousSnapshot = Boolean(
      (prevMem && prevMem.innings === activeInnings) || persistedActive
    );
    const needsInitialBaseline = !hasPreviousSnapshot && (existingRecord?.lastSeq ?? 0) === 0;

    if (!needsInitialBaseline && deltaRuns === 0 && deltaWickets === 0 && deltaBalls === 0) {
      this.lastSnapshots.set(matchId, {
        innings: activeInnings,
        runs: targetRuns,
        wickets: targetWickets,
        legalBalls: targetLegalBalls,
      });
      if (metadataChanged) {
        const updated = await this.store.getMatchDetail(matchId);
        if (updated) {
          await this.wsHub.publishEvent({
            type: 'match_update',
            matchId,
            match: updated,
          });
        }
      }
      return;
    }

    // If joining an already-started match (deltaBalls > 6 or initial load), emit 1 clean sync update
    // carrying exact scoreboard telemetry instead of fabricating dozens of past deliveries.
    if (needsInitialBaseline && (deltaBalls > 6 || (targetRuns === 0 && targetLegalBalls === 0))) {
      const targetOver =
        targetLegalBalls > 0 ? Math.floor((targetLegalBalls - 1) / 6) + 1 : 1;
      const targetBallInOver = targetLegalBalls > 0 ? ((targetLegalBalls - 1) % 6) + 1 : 1;
      const res = await this.store.appendBallAtomic(matchId, () => ({
        runsOffBat: 0,
        extras: 0,
        extraType: null,
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null,
        batter: `${battingShort} Batting`,
        nonStriker: `${battingShort} Partner`,
        bowler: `${bowlingShort} Attack`,
        shot: item.status
          ? `Live feed connected · ${item.status}`
          : `Live scorecard connected (${targetRuns}/${targetWickets} in ${activeExt.oversDisplay} ov)`,
        externalSnapshot: {
          over: targetOver,
          ballInOver: targetBallInOver,
          teamRuns: targetRuns,
          teamWickets: targetWickets,
          legalBallsInnings: targetLegalBalls,
          overs: activeExt.oversDisplay,
          runRate: activeExt.runRate,
        },
      }));

      await this.wsHub.publishEvent({
        type: 'ball',
        matchId,
        ball: res.ball,
        match: res.match,
      });
      const comm = await this.ai.generateBallCommentary(res.ball);
      await this.store.updateBallCommentary(matchId, res.ball.seq, comm);
      await this.wsHub.publishEvent({
        type: 'commentary',
        matchId,
        seq: res.ball.seq,
        cycle: res.ball.cycle,
        commentary: comm,
      });

      this.lastSnapshots.set(matchId, {
        innings: activeInnings,
        runs: targetRuns,
        wickets: targetWickets,
        legalBalls: targetLegalBalls,
      });
      return;
    }

    // Emit incremental sequenced delivery updates for live poll deltas
    const eventsCount = Math.max(1, Math.min(6, deltaBalls || 1));
    const runsPerStep = Math.floor(deltaRuns / eventsCount);
    let remainderRuns = deltaRuns % eventsCount;
    let remainingWickets = deltaWickets;
    let runningRuns = baseRuns;
    let runningWickets = baseWickets;
    let runningBalls = baseBalls;

    for (let i = 0; i < eventsCount; i++) {
      const stepRuns = runsPerStep + (remainderRuns > 0 ? 1 : 0);
      if (remainderRuns > 0) remainderRuns -= 1;
      const stepWicket = remainingWickets > 0 && i === eventsCount - 1;
      if (stepWicket) remainingWickets -= 1;

      const isExtraSync = deltaBalls === 0;
      const addBalls = isExtraSync ? 0 : i === eventsCount - 1 ? targetLegalBalls - runningBalls : Math.max(1, Math.floor((targetLegalBalls - runningBalls) / (eventsCount - i)));
      runningRuns = Math.min(targetRuns, runningRuns + stepRuns);
      runningWickets = Math.min(targetWickets, runningWickets + (stepWicket ? 1 : 0));
      runningBalls = Math.min(targetLegalBalls, runningBalls + addBalls);

      const stepOver = runningBalls > 0 ? Math.floor((runningBalls - 1) / 6) + 1 : 1;
      const stepBallInOver = runningBalls > 0 ? ((runningBalls - 1) % 6) + 1 : 1;
      const stepOversDisplay = formatOvers(runningBalls);
      const stepRunRate = computeRunRate(runningRuns, runningBalls);

      const res = await this.store.appendBallAtomic(matchId, () => ({
        runsOffBat: isExtraSync ? 0 : Math.min(6, stepRuns),
        extras: isExtraSync ? stepRuns : Math.max(0, stepRuns - 6),
        extraType: isExtraSync ? 'wide' : null,
        isLegal: !isExtraSync,
        isWicket: stepWicket,
        wicketType: stepWicket ? 'caught' : null,
        dismissedBatter: stepWicket ? `${battingShort} Batter` : null,
        batter: `${battingShort} Batting`,
        nonStriker: `${battingShort} Partner`,
        bowler: `${bowlingShort} Attack`,
        shot: 'live feed sync update',
        externalSnapshot: {
          over: stepOver,
          ballInOver: stepBallInOver,
          teamRuns: runningRuns,
          teamWickets: runningWickets,
          legalBallsInnings: runningBalls,
          overs: stepOversDisplay,
          runRate: stepRunRate,
        },
      }));

      await this.wsHub.publishEvent({
        type: 'ball',
        matchId,
        ball: res.ball,
        match: res.match,
      });
      const comm = await this.ai.generateBallCommentary(res.ball);
      await this.store.updateBallCommentary(matchId, res.ball.seq, comm);
      await this.wsHub.publishEvent({
        type: 'commentary',
        matchId,
        seq: res.ball.seq,
        cycle: res.ball.cycle,
        commentary: comm,
      });
    }

    this.lastSnapshots.set(matchId, {
      innings: activeInnings,
      runs: targetRuns,
      wickets: targetWickets,
      legalBalls: targetLegalBalls,
    });
  }
}
