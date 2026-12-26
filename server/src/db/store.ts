import {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchDetailView,
  MatchFactSheet,
  MatchRecord,
  NewBallInput,
  PredictionBucket,
  PredictionRecord,
  Role,
  User,
} from '../types.js';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface AppendBallResult {
  ball: BallRecord;
  match: MatchDetailView;
  scoredOver: { innings: 1 | 2; over: number; totalRuns: number; predictionsScored: number } | null;
  inningsCompleted: { innings: 1 | 2; cycle: number } | null;
  cycleResetTo: number | null;
}

export type BallBuilder = (ctx: {
  match: MatchRecord;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legalBallsBefore: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  runsBefore: number;
  wicketsBefore: number;
  target: number | null;
}) => NewBallInput;

export interface MatchStore {
  readonly driver: 'sqlite' | 'postgres';
  init(): Promise<void>;
  close(): Promise<void>;

  // Users
  createUser(input: { email: string; name: string; passwordHash: string; role: Role }): Promise<User>;
  upsertGoogleUser(input: {
    googleId: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
  }): Promise<User>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserByGoogleId(googleId: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  deleteUserByEmail(email: string): Promise<boolean>;

  // Matches & Balls
  listMatches(): Promise<MatchDetailView[]>;
  ensureMatchExists(match: Omit<MatchRecord, 'updatedAt'>): Promise<boolean>;
  createMatch(match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>): Promise<MatchDetailView>;
  upsertExternalMatch(match: Omit<MatchRecord, 'updatedAt' | 'lastSeq' | 'currentCycle'>): Promise<MatchRecord>;
  getMatchRecord(matchId: string): Promise<MatchRecord | null>;
  getMatchDetail(matchId: string): Promise<MatchDetailView | null>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]>;
  getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]>;
  appendBallAtomic(matchId: string, buildBall: BallBuilder): Promise<AppendBallResult>;
  updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void>;
  setMatchAutoSimulate(matchId: string, autoSimulate: boolean): Promise<MatchDetailView>;
  resetMatchCycle(matchId: string): Promise<MatchDetailView>;

  // Predictions & Leaderboard
  createPrediction(input: {
    matchId: string;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord>;
  getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;

  // Chat
  insertChatMessage(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord>;
  getRecentChatMessages(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;

  // Summaries & Facts
  saveInningsSummary(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    summaryText: string;
    highlights: string[];
  }): Promise<InningsSummaryRecord>;
  getInningsSummaries(matchId: string, cycle: number): Promise<InningsSummaryRecord[]>;
  getMatchFactSheet(matchId: string): Promise<MatchFactSheet | null>;
}
