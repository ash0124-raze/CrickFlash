export type Role = 'fan' | 'admin';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketType = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  authProvider?: 'local' | 'google';
  googleId?: string | null;
  avatarUrl?: string | null;
  passwordHash?: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  authProvider?: 'local' | 'google';
  avatarUrl?: string | null;
}

export interface ExternalInningsScore {
  battingTeam: string;
  runs: number;
  wickets: number;
  oversDisplay: string;
  legalBalls: number;
  runRate: number;
}

export type CustomTeamRosters = Record<
  string,
  {
    batters: string[];
    bowlers: string[];
  }
>;

export interface ExternalScoreData {
  statusText?: string | null;
  innings1?: ExternalInningsScore | null;
  innings2?: ExternalInningsScore | null;
  updatedAt: string;
}

export interface MatchRecord {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversLimit: number;
  status: 'live' | 'completed' | 'paused';
  currentCycle: number;
  currentInnings: 1 | 2;
  lastSeq: number;
  battingTeam: string;
  bowlingTeam: string;
  innings1Team: string;
  innings2Team: string;
  autoSimulate: boolean;
  loopForever: boolean;
  winner: string | null;
  resultText: string | null;
  externalScore?: ExternalScoreData | null;
  customRosters?: CustomTeamRosters | null;
  updatedAt: string;
}

export interface BallRecord {
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number; // 1-indexed (Over 1 = 0.1..0.6)
  ballInOver: number; // 1..6 for legal balls
  isLegal: boolean;
  runsOffBat: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  shot: string;
  commentary: string | null;
  teamRuns: number;
  teamWickets: number;
  legalBallsInnings: number;
  overs: string;
  runRate: number;
  createdAt: string;
}

export interface BattingStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
  onStrike: boolean;
}

export interface BowlingStat {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  currentBowler: boolean;
}

export interface InningsSummarySnapshot {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  fours: number;
  sixes: number;
  completed: boolean;
  battingCard: BattingStat[];
  bowlingCard: BowlingStat[];
  overTotals: Record<number, number>;
}

export interface MatchSummaryView {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  oversLimit: number;
  status: 'live' | 'completed' | 'paused';
  currentCycle: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  lastSeq: number;
  currentOver: number;
  nextPredictableOver: number | null;
  autoSimulate: boolean;
  loopForever: boolean;
  winner: string | null;
  resultText: string | null;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: string[];
  createdAt: string;
}

export interface MatchDetailView extends MatchSummaryView {
  innings1: InningsSummarySnapshot;
  innings2: InningsSummarySnapshot | null;
  activeInnings: InningsSummarySnapshot;
  recentBalls: BallRecord[];
  inningsSummaries: InningsSummaryRecord[];
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored';
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  closeHits: number;
  totalPredictions: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface MatchFactSheet {
  matchId: string;
  title: string;
  venue: string;
  status: string;
  oversLimit: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  winner: string | null;
  resultText: string | null;
  innings1: InningsSummarySnapshot;
  innings2: InningsSummarySnapshot | null;
  topScorer: { name: string; team: string; runs: number; balls: number; innings: 1 | 2 } | null;
  topWicketTaker: { name: string; team: string; wickets: number; runsConceded: number; innings: 1 | 2 } | null;
  highestOver: { innings: 1 | 2; over: number; runs: number } | null;
  lastBall: BallRecord | null;
  totalBallsRecorded: number;
}

export interface NewBallInput {
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  shot: string;
  externalSnapshot?: {
    over: number;
    ballInOver: number;
    teamRuns: number;
    teamWickets: number;
    legalBallsInnings: number;
    overs: string;
    runRate: number;
  };
}

export type PubSubEvent =
  | { type: 'ball'; matchId: string; ball: BallRecord; match: MatchDetailView }
  | { type: 'commentary'; matchId: string; seq: number; cycle: number; commentary: string }
  | { type: 'chat'; matchId: string; message: ChatMessageRecord }
  | { type: 'leaderboard'; matchId: string; leaderboard: LeaderboardEntry[] }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummaryRecord }
  | { type: 'cycle_reset'; matchId: string; cycle: number; match: MatchDetailView }
  | { type: 'match_update'; matchId: string; match: MatchDetailView };
