export type Role = 'fan' | 'admin';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  authProvider?: 'local' | 'google';
  avatarUrl?: string | null;
}

export interface BallRecord {
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  runsOffBat: number;
  extras: number;
  totalRuns: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isWicket: boolean;
  wicketType: string | null;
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

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: string[];
  createdAt: string;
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

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
}
