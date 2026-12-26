import crypto from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import {
  buildMatchDetailView,
  buildMatchFactSheet,
  computeInningsState,
  computeRunRate,
  formatOvers,
  scorePredictionBucket,
} from '../engine/cricket.js';
import {
  BallRecord,
  ChatMessageRecord,
  CustomTeamRosters,
  ExternalScoreData,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchDetailView,
  MatchFactSheet,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  Role,
  User,
} from '../types.js';
import {
  AppendBallResult,
  BallBuilder,
  ConflictError,
  MatchStore,
  NotFoundError,
  ValidationError,
} from './store.js';

function rowToUser(raw: Record<string, unknown>): User {
  return {
    id: String(raw.id),
    email: String(raw.email),
    name: String(raw.name),
    role: raw.role as Role,
    authProvider: (raw.auth_provider as User['authProvider']) || 'local',
    googleId: raw.google_id ? String(raw.google_id) : null,
    avatarUrl: raw.avatar_url ? String(raw.avatar_url) : null,
    passwordHash: String(raw.password_hash),
    createdAt: new Date(String(raw.created_at)).toISOString(),
  };
}

function parseExternalScore(raw: unknown): ExternalScoreData | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as ExternalScoreData;
  } catch {
    return null;
  }
}

function parseCustomRosters(raw: unknown): CustomTeamRosters | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as CustomTeamRosters;
  } catch {
    return null;
  }
}

function rowToMatch(raw: Record<string, unknown>): MatchRecord {
  return {
    id: String(raw.id),
    title: String(raw.title),
    teamA: String(raw.team_a),
    teamB: String(raw.team_b),
    teamAShort: String(raw.team_a_short),
    teamBShort: String(raw.team_b_short),
    venue: String(raw.venue),
    oversLimit: Number(raw.overs_limit),
    status: raw.status as MatchRecord['status'],
    currentCycle: Number(raw.current_cycle),
    currentInnings: Number(raw.current_innings) as 1 | 2,
    lastSeq: Number(raw.last_seq),
    battingTeam: String(raw.batting_team),
    bowlingTeam: String(raw.bowling_team),
    innings1Team: String(raw.innings1_team),
    innings2Team: String(raw.innings2_team),
    autoSimulate: Boolean(raw.auto_simulate),
    loopForever: Boolean(raw.loop_forever),
    winner: raw.winner ? String(raw.winner) : null,
    resultText: raw.result_text ? String(raw.result_text) : null,
    externalScore: parseExternalScore(raw.external_score_json),
    customRosters: parseCustomRosters(raw.custom_rosters_json),
    updatedAt: new Date(String(raw.updated_at)).toISOString(),
  };
}

function rowToBall(raw: Record<string, unknown>): BallRecord {
  return {
    id: String(raw.id),
    matchId: String(raw.match_id),
    cycle: Number(raw.cycle),
    seq: Number(raw.seq),
    innings: Number(raw.innings) as 1 | 2,
    over: Number(raw.over),
    ballInOver: Number(raw.ball_in_over),
    isLegal: Boolean(raw.is_legal),
    runsOffBat: Number(raw.runs_off_bat),
    extras: Number(raw.extras),
    totalRuns: Number(raw.total_runs),
    extraType: raw.extra_type ? (String(raw.extra_type) as BallRecord['extraType']) : null,
    isWicket: Boolean(raw.is_wicket),
    wicketType: raw.wicket_type ? (String(raw.wicket_type) as BallRecord['wicketType']) : null,
    dismissedBatter: raw.dismissed_batter ? String(raw.dismissed_batter) : null,
    batter: String(raw.batter),
    nonStriker: String(raw.non_striker),
    bowler: String(raw.bowler),
    shot: String(raw.shot),
    commentary: raw.commentary ? String(raw.commentary) : null,
    teamRuns: Number(raw.team_runs),
    teamWickets: Number(raw.team_wickets),
    legalBallsInnings: Number(raw.legal_balls_innings),
    overs: String(raw.overs_display),
    runRate: Number(raw.run_rate),
    createdAt: new Date(String(raw.created_at)).toISOString(),
  };
}

function rowToPrediction(raw: Record<string, unknown>): PredictionRecord {
  return {
    id: String(raw.id),
    matchId: String(raw.match_id),
    cycle: Number(raw.cycle),
    userId: String(raw.user_id),
    userName: String(raw.user_name),
    innings: Number(raw.innings) as 1 | 2,
    over: Number(raw.over),
    bucket: String(raw.bucket) as PredictionBucket,
    status: String(raw.status) as PredictionRecord['status'],
    actualRuns: raw.actual_runs !== null && raw.actual_runs !== undefined ? Number(raw.actual_runs) : null,
    actualBucket: raw.actual_bucket ? (String(raw.actual_bucket) as PredictionBucket) : null,
    pointsAwarded: Number(raw.points_awarded),
    createdAt: new Date(String(raw.created_at)).toISOString(),
    scoredAt: raw.scored_at ? new Date(String(raw.scored_at)).toISOString() : null,
  };
}

export class PostgresMatchStore implements MatchStore {
  readonly driver = 'postgres' as const;
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
        auth_provider TEXT NOT NULL DEFAULT 'local',
        google_id TEXT,
        avatar_url TEXT,
        created_at TIMESTAMPTZ NOT NULL
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'local';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        team_a_short TEXT NOT NULL,
        team_b_short TEXT NOT NULL,
        venue TEXT NOT NULL,
        overs_limit INTEGER NOT NULL,
        status TEXT NOT NULL,
        current_cycle INTEGER NOT NULL DEFAULT 1,
        current_innings INTEGER NOT NULL DEFAULT 1,
        last_seq INTEGER NOT NULL DEFAULT 0,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        innings1_team TEXT NOT NULL,
        innings2_team TEXT NOT NULL,
        auto_simulate BOOLEAN NOT NULL DEFAULT FALSE,
        loop_forever BOOLEAN NOT NULL DEFAULT FALSE,
        winner TEXT,
        result_text TEXT,
        external_score_json TEXT,
        custom_rosters_json TEXT,
        updated_at TIMESTAMPTZ NOT NULL
      );

      ALTER TABLE matches ADD COLUMN IF NOT EXISTS external_score_json TEXT;
      ALTER TABLE matches ADD COLUMN IF NOT EXISTS custom_rosters_json TEXT;

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        is_legal BOOLEAN NOT NULL,
        runs_off_bat INTEGER NOT NULL DEFAULT 0,
        extras INTEGER NOT NULL DEFAULT 0,
        total_runs INTEGER NOT NULL DEFAULT 0,
        extra_type TEXT,
        is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
        wicket_type TEXT,
        dismissed_batter TEXT,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        shot TEXT NOT NULL,
        commentary TEXT,
        team_runs INTEGER NOT NULL,
        team_wickets INTEGER NOT NULL,
        legal_balls_innings INTEGER NOT NULL,
        overs_display TEXT NOT NULL,
        run_rate DOUBLE PRECISION NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE(match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, innings, over);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        innings INTEGER NOT NULL,
        over INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
        status TEXT NOT NULL DEFAULT 'pending',
        actual_runs INTEGER,
        actual_bucket TEXT,
        points_awarded INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL,
        scored_at TIMESTAMPTZ,
        UNIQUE(match_id, cycle, user_id, innings, over)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, cycle, innings, over);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        innings INTEGER NOT NULL,
        summary_text TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE(match_id, cycle, innings)
      );
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createUser(input: {
    email: string;
    name: string;
    passwordHash: string;
    role: Role;
  }): Promise<User> {
    const id = crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    const now = new Date().toISOString();
    try {
      await this.pool.query(
        'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, email, input.name.trim(), input.passwordHash, input.role, now]
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
    return {
      id,
      email,
      name: input.name.trim(),
      role: input.role,
      passwordHash: input.passwordHash,
      createdAt: now,
    };
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async findUserByGoogleId(googleId: string): Promise<User | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE google_id = $1', [googleId]);
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async upsertGoogleUser(input: {
    googleId: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
  }): Promise<User> {
    return this.withTx(async (client) => {
      const email = input.email.trim().toLowerCase();
      const name = input.name.trim() || email.split('@')[0];
      const avatarUrl = input.avatarUrl || null;

      const byGoogle = await client.query('SELECT * FROM users WHERE google_id = $1 FOR UPDATE', [
        input.googleId,
      ]);
      if (byGoogle.rows[0]) {
        const upd = await client.query(
          'UPDATE users SET name = $1, avatar_url = $2 WHERE id = $3 RETURNING *',
          [name, avatarUrl, byGoogle.rows[0].id]
        );
        return rowToUser(upd.rows[0]);
      }

      const byEmail = await client.query('SELECT * FROM users WHERE email = $1 FOR UPDATE', [
        email,
      ]);
      if (byEmail.rows[0]) {
        const upd = await client.query(
          'UPDATE users SET google_id = $1, avatar_url = COALESCE(avatar_url, $2) WHERE id = $3 RETURNING *',
          [input.googleId, avatarUrl, byEmail.rows[0].id]
        );
        return rowToUser(upd.rows[0]);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const ins = await client.query(
        `INSERT INTO users (id, email, name, password_hash, role, auth_provider, google_id, avatar_url, created_at)
         VALUES ($1, $2, $3, 'google-oauth', 'fan', 'google', $4, $5, $6)
         RETURNING *`,
        [id, email, name, input.googleId, avatarUrl, now]
      );
      return rowToUser(ins.rows[0]);
    });
  }

  async findUserById(id: string): Promise<User | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async deleteUserByEmail(email: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM users WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);
    return (res.rowCount ?? 0) > 0;
  }

  async ensureMatchExists(match: Omit<MatchRecord, 'updatedAt'>): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO matches (
        id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
        status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
        innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      ON CONFLICT (id) DO NOTHING`,
      [
        match.id,
        match.title,
        match.teamA,
        match.teamB,
        match.teamAShort,
        match.teamBShort,
        match.venue,
        match.oversLimit,
        match.status,
        match.currentCycle,
        match.currentInnings,
        match.lastSeq,
        match.battingTeam,
        match.bowlingTeam,
        match.innings1Team,
        match.innings2Team,
        match.autoSimulate,
        match.loopForever,
        match.winner,
        match.resultText,
        now,
      ]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async createMatch(
    match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>
  ): Promise<MatchDetailView> {
    const now = new Date().toISOString();
    const customRostersJson = match.customRosters ? JSON.stringify(match.customRosters) : null;
    try {
      await this.pool.query(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
          status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
          innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text,
          custom_rosters_json, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,0,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [
          match.id,
          match.title,
          match.teamA,
          match.teamB,
          match.teamAShort,
          match.teamBShort,
          match.venue,
          match.oversLimit,
          match.status,
          match.currentInnings,
          match.battingTeam,
          match.bowlingTeam,
          match.innings1Team,
          match.innings2Team,
          match.autoSimulate,
          match.loopForever,
          match.winner,
          match.resultText,
          customRostersJson,
          now,
        ]
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictError('A match with this ID already exists');
      }
      throw err;
    }
    return (await this.getMatchDetail(match.id))!;
  }

  async upsertExternalMatch(
    match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>
  ): Promise<MatchRecord> {
    const now = new Date().toISOString();
    const externalScoreJson = match.externalScore ? JSON.stringify(match.externalScore) : null;
    const res = await this.pool.query(
      `INSERT INTO matches (
        id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
        status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
        innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text,
        external_score_json, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,0,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        venue = EXCLUDED.venue,
        overs_limit = EXCLUDED.overs_limit,
        status = EXCLUDED.status,
        current_innings = EXCLUDED.current_innings,
        batting_team = EXCLUDED.batting_team,
        bowling_team = EXCLUDED.bowling_team,
        innings1_team = EXCLUDED.innings1_team,
        innings2_team = EXCLUDED.innings2_team,
        winner = EXCLUDED.winner,
        result_text = EXCLUDED.result_text,
        external_score_json = EXCLUDED.external_score_json,
        updated_at = EXCLUDED.updated_at
      RETURNING *`,
      [
        match.id,
        match.title,
        match.teamA,
        match.teamB,
        match.teamAShort,
        match.teamBShort,
        match.venue,
        match.oversLimit,
        match.status,
        match.currentInnings,
        match.battingTeam,
        match.bowlingTeam,
        match.innings1Team,
        match.innings2Team,
        match.autoSimulate,
        match.loopForever,
        match.winner,
        match.resultText,
        externalScoreJson,
        now,
      ]
    );
    return rowToMatch(res.rows[0]);
  }

  async listMatches(): Promise<MatchDetailView[]> {
    const res = await this.pool.query(
      `SELECT * FROM matches ORDER BY
       CASE
         WHEN id LIKE 'cd-%' AND status = 'live' THEN 0
         WHEN id LIKE 'local-%' AND status = 'live' THEN 1
         WHEN id = 'demo' THEN 2
         WHEN id LIKE 'cd-%' THEN 3
         ELSE 4
       END,
       updated_at DESC,
       id ASC`
    );
    if (res.rows.length === 0) return [];

    const matches = res.rows.map(rowToMatch);
    const matchIds = matches.map((m) => m.id);
    const cycleByMatch = new Map(matches.map((m) => [m.id, m.currentCycle]));

    const [ballsRes, summariesRes] = await Promise.all([
      this.pool.query(
        'SELECT * FROM balls WHERE match_id = ANY($1) ORDER BY match_id ASC, seq ASC',
        [matchIds]
      ),
      this.pool.query(
        'SELECT * FROM innings_summaries WHERE match_id = ANY($1) ORDER BY innings ASC',
        [matchIds]
      ),
    ]);

    const ballsByMatch = new Map<string, BallRecord[]>();
    for (const row of ballsRes.rows) {
      const mId = String(row.match_id);
      if (Number(row.cycle) !== cycleByMatch.get(mId)) continue;
      let arr = ballsByMatch.get(mId);
      if (!arr) {
        arr = [];
        ballsByMatch.set(mId, arr);
      }
      arr.push(rowToBall(row));
    }

    const summariesByMatch = new Map<string, InningsSummaryRecord[]>();
    for (const row of summariesRes.rows) {
      const mId = String(row.match_id);
      if (Number(row.cycle) !== cycleByMatch.get(mId)) continue;
      let arr = summariesByMatch.get(mId);
      if (!arr) {
        arr = [];
        summariesByMatch.set(mId, arr);
      }
      arr.push({
        id: String(row.id),
        matchId: mId,
        cycle: Number(row.cycle),
        innings: Number(row.innings) as 1 | 2,
        summaryText: String(row.summary_text),
        highlights: JSON.parse(String(row.highlights_json)) as string[],
        createdAt: new Date(String(row.created_at)).toISOString(),
      });
    }

    return matches.map((m) =>
      buildMatchDetailView(
        m,
        ballsByMatch.get(m.id) ?? [],
        summariesByMatch.get(m.id) ?? []
      )
    );
  }

  async getMatchRecord(matchId: string): Promise<MatchRecord | null> {
    const res = await this.pool.query('SELECT * FROM matches WHERE id = $1', [matchId]);
    return res.rows[0] ? rowToMatch(res.rows[0]) : null;
  }

  async getMatchDetail(matchId: string): Promise<MatchDetailView | null> {
    const m = await this.getMatchRecord(matchId);
    if (!m) return null;
    const [balls, summaries] = await Promise.all([
      this.getCycleBalls(matchId, m.currentCycle),
      this.getInningsSummaries(matchId, m.currentCycle),
    ]);
    return buildMatchDetailView(m, balls, summaries);
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    const m = await this.getMatchRecord(matchId);
    if (!m) throw new NotFoundError('Match not found');
    const res = await this.pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [matchId, sinceSeq]
    );
    return res.rows.map(rowToBall);
  }

  async getCycleBalls(matchId: string, cycle: number, client?: PoolClient): Promise<BallRecord[]> {
    const runner = client ?? this.pool;
    const res = await runner.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [matchId, cycle]
    );
    return res.rows.map(rowToBall);
  }

  async appendBallAtomic(matchId: string, buildBall: BallBuilder): Promise<AppendBallResult> {
    return this.withTx(async (client) => {
      const matchRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [
        matchId,
      ]);
      if (!matchRes.rows[0]) throw new NotFoundError('Match not found');
      let match = rowToMatch(matchRes.rows[0]);

      let cycleResetTo: number | null = null;
      let cycleBalls = await this.getCycleBalls(matchId, match.currentCycle, client);
      const preView = buildMatchDetailView(match, cycleBalls);
      let stillEnded =
        match.status === 'completed' ||
        (match.currentInnings === 2 && preView.innings2?.completed === true);

      if (stillEnded && !match.externalScore) {
        if (!match.loopForever) {
          throw new ConflictError('Match has already completed');
        }
        const nextCycle = match.currentCycle + 1;
        const nowReset = new Date().toISOString();
        await client.query(
          `UPDATE matches SET current_cycle = $1, current_innings = 1, batting_team = innings1_team,
           bowling_team = innings2_team, status = 'live', winner = NULL, result_text = NULL, updated_at = $2
           WHERE id = $3`,
          [nextCycle, nowReset, matchId]
        );
        if (nextCycle > 3) {
          await client.query('DELETE FROM balls WHERE match_id = $1 AND cycle < $2', [
            matchId,
            nextCycle - 2,
          ]);
          await client.query('DELETE FROM innings_summaries WHERE match_id = $1 AND cycle < $2', [
            matchId,
            nextCycle - 2,
          ]);
        }
        match = {
          ...match,
          currentCycle: nextCycle,
          currentInnings: 1,
          battingTeam: match.innings1Team,
          bowlingTeam: match.innings2Team,
          status: 'live',
          winner: null,
          resultText: null,
          updatedAt: nowReset,
        };
        cycleBalls = [];
        cycleResetTo = nextCycle;
        stillEnded = false;
      }

      const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
      const inn2Balls = cycleBalls.filter((b) => b.innings === 2);
      const inn1Short = match.innings1Team === match.teamB ? match.teamBShort : match.teamAShort;
      const inn2Short = match.innings2Team === match.teamA ? match.teamAShort : match.teamBShort;
      const inn1State = computeInningsState(
        1,
        match.innings1Team,
        match.innings2Team,
        inn1Balls,
        match.oversLimit,
        null,
        match.customRosters,
        inn1Short,
        inn2Short
      );
      const target = match.currentInnings === 2 ? inn1State.runs + 1 : null;
      const activeInnings: 1 | 2 = match.currentInnings;
      const activeBalls = activeInnings === 2 ? inn2Balls : inn1Balls;
      const activeState =
        activeInnings === 2
          ? computeInningsState(
              2,
              match.innings2Team,
              match.innings1Team,
              inn2Balls,
              match.oversLimit,
              target,
              match.customRosters,
              inn2Short,
              inn1Short
            )
          : inn1State;

      const over = Math.floor(activeState.legalBalls / 6) + 1;
      const ballInOver = (activeState.legalBalls % 6) + 1;

      const input = buildBall({
        match,
        innings: activeInnings,
        over,
        ballInOver,
        legalBallsBefore: activeState.legalBalls,
        striker: activeState.striker,
        nonStriker: activeState.nonStriker,
        bowler: activeState.currentBowler,
        battingTeam: activeState.battingTeam,
        bowlingTeam: activeState.bowlingTeam,
        runsBefore: activeState.runs,
        wicketsBefore: activeState.wickets,
        target,
      });

      if (stillEnded && !input.externalSnapshot) {
        throw new ConflictError('Match has already completed');
      }

      const snap = input.externalSnapshot;
      const totalRuns = input.runsOffBat + input.extras;
      const newTeamRuns = snap ? snap.teamRuns : activeState.runs + totalRuns;
      const newTeamWickets = snap
        ? snap.teamWickets
        : activeState.wickets + (input.isWicket ? 1 : 0);
      const newLegalBalls = snap
        ? snap.legalBallsInnings
        : activeState.legalBalls + (input.isLegal ? 1 : 0);
      const effectiveOver = snap ? snap.over : over;
      const effectiveBallInOver = snap ? snap.ballInOver : ballInOver;
      const oversDisplay = snap ? snap.overs : formatOvers(newLegalBalls);
      const runRate = snap ? snap.runRate : computeRunRate(newTeamRuns, newLegalBalls);
      const seq = match.lastSeq + 1;
      const now = new Date().toISOString();
      const ballId = crypto.randomUUID();

      const ballRecord: BallRecord = {
        id: ballId,
        matchId,
        cycle: match.currentCycle,
        seq,
        innings: activeInnings,
        over: effectiveOver,
        ballInOver: effectiveBallInOver,
        isLegal: input.isLegal,
        runsOffBat: input.runsOffBat,
        extras: input.extras,
        totalRuns,
        extraType: input.extraType,
        isWicket: input.isWicket,
        wicketType: input.wicketType,
        dismissedBatter: input.dismissedBatter,
        batter: input.batter,
        nonStriker: input.nonStriker,
        bowler: input.bowler,
        shot: input.shot,
        commentary: null,
        teamRuns: newTeamRuns,
        teamWickets: newTeamWickets,
        legalBallsInnings: newLegalBalls,
        overs: oversDisplay,
        runRate,
        createdAt: now,
      };

      await client.query(
        `INSERT INTO balls (
          id, match_id, cycle, seq, innings, over, ball_in_over, is_legal,
          runs_off_bat, extras, total_runs, extra_type, is_wicket, wicket_type,
          dismissed_batter, batter, non_striker, bowler, shot, commentary,
          team_runs, team_wickets, legal_balls_innings, overs_display, run_rate, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
        [
          ballRecord.id,
          ballRecord.matchId,
          ballRecord.cycle,
          ballRecord.seq,
          ballRecord.innings,
          ballRecord.over,
          ballRecord.ballInOver,
          ballRecord.isLegal,
          ballRecord.runsOffBat,
          ballRecord.extras,
          ballRecord.totalRuns,
          ballRecord.extraType,
          ballRecord.isWicket,
          ballRecord.wicketType,
          ballRecord.dismissedBatter,
          ballRecord.batter,
          ballRecord.nonStriker,
          ballRecord.bowler,
          ballRecord.shot,
          ballRecord.commentary,
          ballRecord.teamRuns,
          ballRecord.teamWickets,
          ballRecord.legalBallsInnings,
          ballRecord.overs,
          ballRecord.runRate,
          ballRecord.createdAt,
        ]
      );

      const maxLegalBalls = match.oversLimit * 6;
      const targetReached = !snap && target !== null && newTeamRuns >= target;
      const inningsFinishedNow =
        !snap && (newTeamWickets >= 10 || newLegalBalls >= maxLegalBalls || targetReached);
      const overFinishedNow =
        !snap && ((input.isLegal && newLegalBalls % 6 === 0) || inningsFinishedNow);

      let scoredOver: AppendBallResult['scoredOver'] = null;
      if (overFinishedNow) {
        const overRunsSoFar =
          activeBalls.filter((b) => b.over === over).reduce((acc, b) => acc + b.totalRuns, 0) +
          totalRuns;
        const predRes = await client.query(
          `SELECT * FROM predictions WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND status = 'pending' FOR UPDATE`,
          [matchId, match.currentCycle, activeInnings, over]
        );
        for (const pRow of predRes.rows) {
          const pred = rowToPrediction(pRow);
          const { actualBucket, points } = scorePredictionBucket(pred.bucket, overRunsSoFar);
          await client.query(
            `UPDATE predictions SET status = 'scored', actual_runs = $1, actual_bucket = $2, points_awarded = $3, scored_at = $4 WHERE id = $5`,
            [overRunsSoFar, actualBucket, points, now, pred.id]
          );
        }
        scoredOver = {
          innings: activeInnings,
          over,
          totalRuns: overRunsSoFar,
          predictionsScored: predRes.rows.length,
        };
      }

      let nextInnings: 1 | 2 = match.currentInnings;
      let nextBattingTeam = match.battingTeam;
      let nextBowlingTeam = match.bowlingTeam;
      let nextStatus = match.status;
      let winner = match.winner;
      let resultText = match.resultText;
      let inningsCompleted: AppendBallResult['inningsCompleted'] = null;

      if (inningsFinishedNow) {
        inningsCompleted = { innings: activeInnings, cycle: match.currentCycle };
        if (activeInnings === 1) {
          nextInnings = 2;
          nextBattingTeam = match.innings2Team;
          nextBowlingTeam = match.innings1Team;
        } else {
          if (!match.loopForever) nextStatus = 'completed';
          if (targetReached) {
            const wicketsLeft = Math.max(0, 10 - newTeamWickets);
            winner = match.innings2Team;
            resultText = `${match.innings2Team} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
          } else if (newTeamRuns === inn1State.runs) {
            winner = 'Tie';
            resultText = 'Match tied!';
          } else {
            const runMargin = inn1State.runs - newTeamRuns;
            winner = match.innings1Team;
            resultText = `${match.innings1Team} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
          }
        }
      }

      await client.query(
        `UPDATE matches SET last_seq = $1, current_innings = $2, batting_team = $3, bowling_team = $4,
         status = $5, winner = $6, result_text = $7, updated_at = $8 WHERE id = $9`,
        [
          seq,
          nextInnings,
          nextBattingTeam,
          nextBowlingTeam,
          nextStatus,
          winner,
          resultText,
          now,
          matchId,
        ]
      );

      const updatedMatch: MatchRecord = {
        ...match,
        lastSeq: seq,
        currentInnings: nextInnings,
        battingTeam: nextBattingTeam,
        bowlingTeam: nextBowlingTeam,
        status: nextStatus,
        winner,
        resultText,
        updatedAt: now,
      };
      const updatedBalls = [...cycleBalls, ballRecord];
      const summaries = await this.getInningsSummaries(matchId, updatedMatch.currentCycle, client);
      const matchDetail = buildMatchDetailView(updatedMatch, updatedBalls, summaries);

      return {
        ball: ballRecord,
        match: matchDetail,
        scoredOver,
        inningsCompleted,
        cycleResetTo,
      };
    });
  }

  async updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
    await this.pool.query('UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3', [
      commentary,
      matchId,
      seq,
    ]);
  }

  async setMatchAutoSimulate(matchId: string, autoSimulate: boolean): Promise<MatchDetailView> {
    const status = autoSimulate ? 'live' : 'paused';
    const res = await this.pool.query(
      'UPDATE matches SET auto_simulate = $1, status = $2, updated_at = $3 WHERE id = $4 RETURNING id',
      [autoSimulate, status, new Date().toISOString(), matchId]
    );
    if (res.rowCount === 0) throw new NotFoundError('Match not found');
    return (await this.getMatchDetail(matchId))!;
  }

  async resetMatchCycle(matchId: string): Promise<MatchDetailView> {
    return this.withTx(async (client) => {
      const mRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!mRes.rows[0]) throw new NotFoundError('Match not found');
      const match = rowToMatch(mRes.rows[0]);
      const nextCycle = match.currentCycle + 1;
      const now = new Date().toISOString();
      const upd = await client.query(
        `UPDATE matches SET current_cycle = $1, current_innings = 1, batting_team = innings1_team,
         bowling_team = innings2_team, status = 'live', winner = NULL, result_text = NULL, updated_at = $2
         WHERE id = $3 RETURNING *`,
        [nextCycle, now, matchId]
      );
      return buildMatchDetailView(rowToMatch(upd.rows[0]), [], []);
    });
  }

  async createPrediction(input: {
    matchId: string;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    return this.withTx(async (client) => {
      const mRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [
        input.matchId,
      ]);
      if (!mRes.rows[0]) throw new NotFoundError('Match not found');
      const match = rowToMatch(mRes.rows[0]);

      if (match.status === 'completed') throw new ConflictError('Match has already completed');
      if (input.innings !== 1 && input.innings !== 2) {
        throw new ValidationError('innings must be 1 or 2');
      }
      if (!Number.isInteger(input.over) || input.over < 1 || input.over > match.oversLimit) {
        throw new ValidationError(`over must be an integer between 1 and ${match.oversLimit}`);
      }
      if (input.innings < match.currentInnings) {
        throw new ConflictError('That innings has already completed');
      }

      const cycleBalls = await this.getCycleBalls(match.id, match.currentCycle, client);
      const view = buildMatchDetailView(match, cycleBalls);
      if (input.innings === 2 && view.innings2?.completed) {
        throw new ConflictError('Match cycle is already completed');
      }
      if (input.innings === 1 && view.innings1.completed) {
        throw new ConflictError('Innings 1 has already completed');
      }

      const existingBall = await client.query(
        'SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 LIMIT 1',
        [match.id, match.currentCycle, input.innings, input.over]
      );
      if (existingBall.rows.length > 0) {
        throw new ConflictError(`Over ${input.over} of innings ${input.innings} has already started`);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      try {
        await client.query(
          `INSERT INTO predictions (
            id, match_id, cycle, user_id, user_name, innings, over, bucket, status, points_awarded, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',0,$9)`,
          [
            id,
            match.id,
            match.currentCycle,
            input.userId,
            input.userName,
            input.innings,
            input.over,
            input.bucket,
            now,
          ]
        );
      } catch (err: unknown) {
        if ((err as { code?: string })?.code === '23505') {
          throw new ConflictError('You have already submitted a prediction for this over');
        }
        throw err;
      }

      return {
        id,
        matchId: match.id,
        cycle: match.currentCycle,
        userId: input.userId,
        userName: input.userName,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        status: 'pending',
        actualRuns: null,
        actualBucket: null,
        pointsAwarded: 0,
        createdAt: now,
        scoredAt: null,
      };
    });
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const m = await this.getMatchRecord(matchId);
    if (!m) throw new NotFoundError('Match not found');
    const res = await this.pool.query(
      'SELECT * FROM predictions WHERE match_id = $1 AND cycle = $2 AND user_id = $3 ORDER BY innings DESC, over DESC',
      [matchId, m.currentCycle, userId]
    );
    return res.rows.map(rowToPrediction);
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const m = await this.getMatchRecord(matchId);
    if (!m) throw new NotFoundError('Match not found');
    const res = await this.pool.query(
      `SELECT
        user_id,
        MAX(user_name) AS name,
        SUM(points_awarded)::int AS points,
        SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END)::int AS exact_hits,
        SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END)::int AS close_hits,
        COUNT(*)::int AS total_predictions
       FROM predictions
       WHERE match_id = $1
       GROUP BY user_id
       ORDER BY points DESC, exact_hits DESC, total_predictions ASC, name ASC`,
      [matchId]
    );
    return res.rows.map((r, i) => ({
      rank: i + 1,
      userId: String(r.user_id),
      name: String(r.name),
      points: Number(r.points ?? 0),
      exactHits: Number(r.exact_hits ?? 0),
      closeHits: Number(r.close_hits ?? 0),
      totalPredictions: Number(r.total_predictions ?? 0),
    }));
  }

  async insertChatMessage(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord> {
    const m = await this.getMatchRecord(input.matchId);
    if (!m) throw new NotFoundError('Match not found');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.pool.query(
      'INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, input.matchId, input.userId, input.userName, input.text, now]
    );
    await this.pool.query(
      `DELETE FROM chat_messages WHERE match_id = $1 AND id NOT IN (
        SELECT id FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT 500
      )`,
      [input.matchId]
    );
    return {
      id,
      matchId: input.matchId,
      userId: input.userId,
      userName: input.userName,
      text: input.text,
      createdAt: now,
    };
  }

  async getRecentChatMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const m = await this.getMatchRecord(matchId);
    if (!m) throw new NotFoundError('Match not found');
    const res = await this.pool.query(
      'SELECT * FROM (SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2) sub ORDER BY created_at ASC',
      [matchId, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      text: String(r.text),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async saveInningsSummary(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    summaryText: string;
    highlights: string[];
  }): Promise<InningsSummaryRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO innings_summaries (id, match_id, cycle, innings, summary_text, highlights_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
         summary_text = EXCLUDED.summary_text,
         highlights_json = EXCLUDED.highlights_json`,
      [id, input.matchId, input.cycle, input.innings, input.summaryText, JSON.stringify(input.highlights), now]
    );
    return {
      id,
      matchId: input.matchId,
      cycle: input.cycle,
      innings: input.innings,
      summaryText: input.summaryText,
      highlights: input.highlights,
      createdAt: now,
    };
  }

  async getInningsSummaries(
    matchId: string,
    cycle: number,
    client?: PoolClient
  ): Promise<InningsSummaryRecord[]> {
    const runner = client ?? this.pool;
    const res = await runner.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC',
      [matchId, cycle]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings) as 1 | 2,
      summaryText: String(r.summary_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async getMatchFactSheet(matchId: string): Promise<MatchFactSheet | null> {
    const m = await this.getMatchRecord(matchId);
    if (!m) return null;
    const balls = await this.getCycleBalls(matchId, m.currentCycle);
    const summaries = await this.getInningsSummaries(matchId, m.currentCycle);
    const detail = buildMatchDetailView(m, balls, summaries);
    return buildMatchFactSheet(detail, balls);
  }
}
