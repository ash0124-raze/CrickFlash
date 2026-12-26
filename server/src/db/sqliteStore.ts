import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
    createdAt: String(raw.created_at),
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
    autoSimulate: Number(raw.auto_simulate) === 1,
    loopForever: Number(raw.loop_forever) === 1,
    winner: raw.winner ? String(raw.winner) : null,
    resultText: raw.result_text ? String(raw.result_text) : null,
    externalScore: parseExternalScore(raw.external_score_json),
    customRosters: parseCustomRosters(raw.custom_rosters_json),
    updatedAt: String(raw.updated_at),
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
    isLegal: Number(raw.is_legal) === 1,
    runsOffBat: Number(raw.runs_off_bat),
    extras: Number(raw.extras),
    totalRuns: Number(raw.total_runs),
    extraType: raw.extra_type ? (String(raw.extra_type) as BallRecord['extraType']) : null,
    isWicket: Number(raw.is_wicket) === 1,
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
    createdAt: String(raw.created_at),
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
    createdAt: String(raw.created_at),
    scoredAt: raw.scored_at ? String(raw.scored_at) : null,
  };
}

export class SqliteMatchStore implements MatchStore {
  readonly driver = 'sqlite' as const;
  private db: DatabaseSync;

  constructor(private readonly dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
  }

  async init(): Promise<void> {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
        auth_provider TEXT NOT NULL DEFAULT 'local',
        google_id TEXT,
        avatar_url TEXT,
        created_at TEXT NOT NULL
      );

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
        auto_simulate INTEGER NOT NULL DEFAULT 0,
        loop_forever INTEGER NOT NULL DEFAULT 0,
        winner TEXT,
        result_text TEXT,
        external_score_json TEXT,
        custom_rosters_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        is_legal INTEGER NOT NULL,
        runs_off_bat INTEGER NOT NULL DEFAULT 0,
        extras INTEGER NOT NULL DEFAULT 0,
        total_runs INTEGER NOT NULL DEFAULT 0,
        extra_type TEXT,
        is_wicket INTEGER NOT NULL DEFAULT 0,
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
        run_rate REAL NOT NULL,
        created_at TEXT NOT NULL,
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
        created_at TEXT NOT NULL,
        scored_at TEXT,
        UNIQUE(match_id, cycle, user_id, innings, over)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, cycle, innings, over);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        innings INTEGER NOT NULL,
        summary_text TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings)
      );
    `);

    const userCols = this.db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
    const colNames = new Set(userCols.map((c) => c.name));
    if (!colNames.has('auth_provider')) {
      this.db.exec("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'");
    }
    if (!colNames.has('google_id')) {
      this.db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
    }
    if (!colNames.has('avatar_url')) {
      this.db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
    }
    this.db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL'
    );

    const matchCols = this.db.prepare('PRAGMA table_info(matches)').all() as Array<{ name: string }>;
    const matchColNames = new Set(matchCols.map((c) => c.name));
    if (!matchColNames.has('external_score_json')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN external_score_json TEXT');
    }
    if (!matchColNames.has('custom_rosters_json')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN custom_rosters_json TEXT');
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }

  private withImmediateTx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async createUser(input: {
    email: string;
    name: string;
    passwordHash: string;
    role: Role;
  }): Promise<User> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    try {
      this.db
        .prepare(
          'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(id, email, input.name.trim(), input.passwordHash, input.role, now);
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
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
    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    return row ? rowToUser(row) : null;
  }

  async findUserByGoogleId(googleId: string): Promise<User | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE google_id = ?')
      .get(googleId) as Record<string, unknown> | undefined;
    return row ? rowToUser(row) : null;
  }

  async upsertGoogleUser(input: {
    googleId: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
  }): Promise<User> {
    return this.withImmediateTx(() => {
      const email = input.email.trim().toLowerCase();
      const name = input.name.trim() || email.split('@')[0];
      const avatarUrl = input.avatarUrl || null;

      const byGoogle = this.db
        .prepare('SELECT * FROM users WHERE google_id = ?')
        .get(input.googleId) as Record<string, unknown> | undefined;
      if (byGoogle) {
        this.db
          .prepare('UPDATE users SET name = ?, avatar_url = ? WHERE id = ?')
          .run(name, avatarUrl, String(byGoogle.id));
        const updated = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(String(byGoogle.id)) as Record<string, unknown>;
        return rowToUser(updated);
      }

      const byEmail = this.db
        .prepare('SELECT * FROM users WHERE email = ?')
        .get(email) as Record<string, unknown> | undefined;
      if (byEmail) {
        this.db
          .prepare('UPDATE users SET google_id = ?, avatar_url = COALESCE(avatar_url, ?) WHERE id = ?')
          .run(input.googleId, avatarUrl, String(byEmail.id));
        const updated = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(String(byEmail.id)) as Record<string, unknown>;
        return rowToUser(updated);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO users (id, email, name, password_hash, role, auth_provider, google_id, avatar_url, created_at)
           VALUES (?, ?, ?, 'google-oauth', 'fan', 'google', ?, ?, ?)`
        )
        .run(id, email, name, input.googleId, avatarUrl, now);

      return {
        id,
        email,
        name,
        role: 'fan',
        authProvider: 'google',
        googleId: input.googleId,
        avatarUrl,
        passwordHash: 'google-oauth',
        createdAt: now,
      };
    });
  }

  async findUserById(id: string): Promise<User | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? rowToUser(row) : null;
  }

  async deleteUserByEmail(email: string): Promise<boolean> {
    const info = this.db.prepare('DELETE FROM users WHERE email = ?').run(email.trim().toLowerCase());
    return info.changes > 0;
  }

  async ensureMatchExists(match: Omit<MatchRecord, 'updatedAt'>): Promise<boolean> {
    const existing = this.db
      .prepare('SELECT id FROM matches WHERE id = ?')
      .get(match.id) as Record<string, unknown> | undefined;
    if (existing) return false;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
          status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
          innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        match.autoSimulate ? 1 : 0,
        match.loopForever ? 1 : 0,
        match.winner,
        match.resultText,
        now
      );
      return true;
  }

  async createMatch(
    match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>
  ): Promise<MatchDetailView> {
    const now = new Date().toISOString();
    const customRostersJson = match.customRosters ? JSON.stringify(match.customRosters) : null;
    try {
      this.db
        .prepare(
          `INSERT INTO matches (
            id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
            status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
            innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text,
            custom_rosters_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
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
          match.autoSimulate ? 1 : 0,
          match.loopForever ? 1 : 0,
          match.winner,
          match.resultText,
          customRostersJson,
          now
        );
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        throw new ConflictError('A match with this ID already exists');
      }
      throw err;
    }
    return (await this.getMatchDetail(match.id))!;
  }

  async upsertExternalMatch(
    match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>
  ): Promise<MatchRecord> {
    const existing = await this.getMatchRecord(match.id);
    const now = new Date().toISOString();
    const externalScoreJson = match.externalScore ? JSON.stringify(match.externalScore) : null;
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO matches (
            id, title, team_a, team_b, team_a_short, team_b_short, venue, overs_limit,
            status, current_cycle, current_innings, last_seq, batting_team, bowling_team,
            innings1_team, innings2_team, auto_simulate, loop_forever, winner, result_text,
            external_score_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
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
          match.autoSimulate ? 1 : 0,
          match.loopForever ? 1 : 0,
          match.winner,
          match.resultText,
          externalScoreJson,
          now
        );
      return (await this.getMatchRecord(match.id))!;
    }

    this.db
      .prepare(
        `UPDATE matches SET title = ?, venue = ?, overs_limit = ?, status = ?, current_innings = ?,
         batting_team = ?, bowling_team = ?, innings1_team = ?, innings2_team = ?,
         winner = ?, result_text = ?, external_score_json = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        match.title,
        match.venue,
        match.oversLimit,
        match.status,
        match.currentInnings,
        match.battingTeam,
        match.bowlingTeam,
        match.innings1Team,
        match.innings2Team,
        match.winner,
        match.resultText,
        externalScoreJson,
        now,
        match.id
      );
    return (await this.getMatchRecord(match.id))!;
  }

  async listMatches(): Promise<MatchDetailView[]> {
    const rows = this.db
      .prepare(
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
      )
      .all() as Record<string, unknown>[];
    return rows.map((row) => {
      const m = rowToMatch(row);
      const cycleBalls = this.getCycleBallsSync(m.id, m.currentCycle);
      const summaries = this.getInningsSummariesSync(m.id, m.currentCycle);
      return buildMatchDetailView(m, cycleBalls, summaries);
    });
  }

  async getMatchRecord(matchId: string): Promise<MatchRecord | null> {
    const row = this.db
      .prepare('SELECT * FROM matches WHERE id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    return row ? rowToMatch(row) : null;
  }

  private getCycleBallsSync(matchId: string, cycle: number): BallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map(rowToBall);
  }

  private getInningsSummariesSync(matchId: string, cycle: number): InningsSummaryRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings) as 1 | 2,
      summaryText: String(r.summary_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      createdAt: String(r.created_at),
    }));
  }

  async getMatchDetail(matchId: string): Promise<MatchDetailView | null> {
    const match = await this.getMatchRecord(matchId);
    if (!match) return null;
    const cycleBalls = this.getCycleBallsSync(matchId, match.currentCycle);
    const summaries = this.getInningsSummariesSync(matchId, match.currentCycle);
    return buildMatchDetailView(match, cycleBalls, summaries);
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    const match = await this.getMatchRecord(matchId);
    if (!match) throw new NotFoundError('Match not found');
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, sinceSeq) as Record<string, unknown>[];
    return rows.map(rowToBall);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]> {
    return this.getCycleBallsSync(matchId, cycle);
  }

  async appendBallAtomic(matchId: string, buildBall: BallBuilder): Promise<AppendBallResult> {
    return this.withImmediateTx(() => {
      const matchRow = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(matchId) as Record<string, unknown> | undefined;
      if (!matchRow) throw new NotFoundError('Match not found');
      let match = rowToMatch(matchRow);

      let cycleResetTo: number | null = null;
      let cycleBalls = this.getCycleBallsSync(matchId, match.currentCycle);

      // Check if previous cycle ended and should loop automatically (external feeds bypass pre-check until after buildBall)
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
        this.db
          .prepare(
            `UPDATE matches SET current_cycle = ?, current_innings = 1, batting_team = innings1_team,
             bowling_team = innings2_team, status = 'live', winner = NULL, result_text = NULL, updated_at = ?
             WHERE id = ?`
          )
          .run(nextCycle, nowReset, matchId);
        // Prune very old cycles if demo has looped many times to keep DB fast
        if (nextCycle > 3) {
          this.db.prepare('DELETE FROM balls WHERE match_id = ? AND cycle < ?').run(matchId, nextCycle - 2);
          this.db
            .prepare('DELETE FROM innings_summaries WHERE match_id = ? AND cycle < ?')
            .run(matchId, nextCycle - 2);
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

      this.db
        .prepare(
          `INSERT INTO balls (
            id, match_id, cycle, seq, innings, over, ball_in_over, is_legal,
            runs_off_bat, extras, total_runs, extra_type, is_wicket, wicket_type,
            dismissed_batter, batter, non_striker, bowler, shot, commentary,
            team_runs, team_wickets, legal_balls_innings, overs_display, run_rate, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          ballRecord.id,
          ballRecord.matchId,
          ballRecord.cycle,
          ballRecord.seq,
          ballRecord.innings,
          ballRecord.over,
          ballRecord.ballInOver,
          ballRecord.isLegal ? 1 : 0,
          ballRecord.runsOffBat,
          ballRecord.extras,
          ballRecord.totalRuns,
          ballRecord.extraType,
          ballRecord.isWicket ? 1 : 0,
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
          ballRecord.createdAt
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
        const pendingPreds = this.db
          .prepare(
            `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? AND status = 'pending'`
          )
          .all(matchId, match.currentCycle, activeInnings, over) as Record<string, unknown>[];

        for (const pRow of pendingPreds) {
          const pred = rowToPrediction(pRow);
          const { actualBucket, points } = scorePredictionBucket(pred.bucket, overRunsSoFar);
          this.db
            .prepare(
              `UPDATE predictions SET status = 'scored', actual_runs = ?, actual_bucket = ?, points_awarded = ?, scored_at = ? WHERE id = ?`
            )
            .run(overRunsSoFar, actualBucket, points, now, pred.id);
        }

        scoredOver = {
          innings: activeInnings,
          over,
          totalRuns: overRunsSoFar,
          predictionsScored: pendingPreds.length,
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
          // Match completed
          if (!match.loopForever) {
            nextStatus = 'completed';
          }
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

      this.db
        .prepare(
          `UPDATE matches SET last_seq = ?, current_innings = ?, batting_team = ?, bowling_team = ?,
           status = ?, winner = ?, result_text = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          seq,
          nextInnings,
          nextBattingTeam,
          nextBowlingTeam,
          nextStatus,
          winner,
          resultText,
          now,
          matchId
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
      const summaries = this.getInningsSummariesSync(matchId, updatedMatch.currentCycle);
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
    this.db
      .prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?')
      .run(commentary, matchId, seq);
  }

  async setMatchAutoSimulate(matchId: string, autoSimulate: boolean): Promise<MatchDetailView> {
    const match = await this.getMatchRecord(matchId);
    if (!match) throw new NotFoundError('Match not found');
    const now = new Date().toISOString();
    const status = autoSimulate ? 'live' : 'paused';
    this.db
      .prepare('UPDATE matches SET auto_simulate = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(autoSimulate ? 1 : 0, status, now, matchId);
    return (await this.getMatchDetail(matchId))!;
  }

  async resetMatchCycle(matchId: string): Promise<MatchDetailView> {
    return this.withImmediateTx(() => {
      const row = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(matchId) as Record<string, unknown> | undefined;
      if (!row) throw new NotFoundError('Match not found');
      const match = rowToMatch(row);
      const nextCycle = match.currentCycle + 1;
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE matches SET current_cycle = ?, current_innings = 1, batting_team = innings1_team,
           bowling_team = innings2_team, status = 'live', winner = NULL, result_text = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(nextCycle, now, matchId);
      const updated = rowToMatch(
        this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as Record<string, unknown>
      );
      return buildMatchDetailView(updated, [], []);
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
    return this.withImmediateTx(() => {
      const matchRow = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(input.matchId) as Record<string, unknown> | undefined;
      if (!matchRow) throw new NotFoundError('Match not found');
      const match = rowToMatch(matchRow);

      if (match.status === 'completed') {
        throw new ConflictError('Match has already completed');
      }
      if (input.innings !== 1 && input.innings !== 2) {
        throw new ValidationError('innings must be 1 or 2');
      }
      if (!Number.isInteger(input.over) || input.over < 1 || input.over > match.oversLimit) {
        throw new ValidationError(`over must be an integer between 1 and ${match.oversLimit}`);
      }
      if (input.innings < match.currentInnings) {
        throw new ConflictError('That innings has already completed');
      }

      // Check whether the cycle has already completed (awaiting loop reset)
      const cycleBalls = this.getCycleBallsSync(match.id, match.currentCycle);
      const view = buildMatchDetailView(match, cycleBalls);
      if (input.innings === 2 && view.innings2?.completed) {
        throw new ConflictError('Match cycle is already completed');
      }
      if (input.innings === 1 && view.innings1.completed) {
        throw new ConflictError('Innings 1 has already completed');
      }

      // Lock when the over starts (any ball recorded in that over)
      const existingBall = this.db
        .prepare(
          'SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? LIMIT 1'
        )
        .get(match.id, match.currentCycle, input.innings, input.over);
      if (existingBall) {
        throw new ConflictError(`Over ${input.over} of innings ${input.innings} has already started`);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      try {
        this.db
          .prepare(
            `INSERT INTO predictions (
              id, match_id, cycle, user_id, user_name, innings, over, bucket, status, points_awarded, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`
          )
          .run(
            id,
            match.id,
            match.currentCycle,
            input.userId,
            input.userName,
            input.innings,
            input.over,
            input.bucket,
            now
          );
      } catch (err) {
        if (err instanceof Error && err.message.includes('UNIQUE')) {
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
    const match = await this.getMatchRecord(matchId);
    if (!match) throw new NotFoundError('Match not found');
    const rows = this.db
      .prepare(
        'SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? ORDER BY innings DESC, over DESC'
      )
      .all(matchId, match.currentCycle, userId) as Record<string, unknown>[];
    return rows.map(rowToPrediction);
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const match = await this.getMatchRecord(matchId);
    if (!match) throw new NotFoundError('Match not found');
    const rows = this.db
      .prepare(
        `SELECT
          user_id,
          MAX(user_name) AS name,
          SUM(points_awarded) AS points,
          SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) AS exact_hits,
          SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) AS close_hits,
          COUNT(*) AS total_predictions
         FROM predictions
         WHERE match_id = ?
         GROUP BY user_id
         ORDER BY points DESC, exact_hits DESC, total_predictions ASC, name ASC`
      )
      .all(matchId) as Record<string, unknown>[];

    return rows.map((r, index) => ({
      rank: index + 1,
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
    const match = await this.getMatchRecord(input.matchId);
    if (!match) throw new NotFoundError('Match not found');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.matchId, input.userId, input.userName, input.text, now);

    // Keep bounded chat history per match (500 newest) to protect free-tier storage
    this.db
      .prepare(
        `DELETE FROM chat_messages WHERE match_id = ? AND id NOT IN (
          SELECT id FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT 500
        )`
      )
      .run(input.matchId, input.matchId);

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
    const match = await this.getMatchRecord(matchId);
    if (!match) throw new NotFoundError('Match not found');
    const rows = this.db
      .prepare(
        'SELECT * FROM (SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC'
      )
      .all(matchId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      text: String(r.text),
      createdAt: String(r.created_at),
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
    const highlightsJson = JSON.stringify(input.highlights);
    this.db
      .prepare(
        `INSERT INTO innings_summaries (id, match_id, cycle, innings, summary_text, highlights_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
           summary_text = excluded.summary_text,
           highlights_json = excluded.highlights_json`
      )
      .run(id, input.matchId, input.cycle, input.innings, input.summaryText, highlightsJson, now);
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

  async getInningsSummaries(matchId: string, cycle: number): Promise<InningsSummaryRecord[]> {
    return this.getInningsSummariesSync(matchId, cycle);
  }

  async getMatchFactSheet(matchId: string): Promise<MatchFactSheet | null> {
    const match = await this.getMatchRecord(matchId);
    if (!match) return null;
    const cycleBalls = this.getCycleBallsSync(matchId, match.currentCycle);
    const summaries = this.getInningsSummariesSync(matchId, match.currentCycle);
    const detail = buildMatchDetailView(match, cycleBalls, summaries);
    return buildMatchFactSheet(detail, cycleBalls);
  }
}
