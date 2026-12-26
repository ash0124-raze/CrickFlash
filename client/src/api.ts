import {
  AskResponse,
  BallRecord,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchDetailView,
  MatchSummaryView,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterMs?: number
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error || data.reason || `Request failed (${res.status})`),
      typeof data.retryAfterMs === 'number' ? data.retryAfterMs : undefined
    );
  }
  return data as T;
}

const OFFLINE_CACHE_KEY = 'krikbuzz_offline_snapshot_v1';

export function saveOfflineSnapshot(matchId: string, detail: MatchDetailView): void {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, MatchDetailView>) : {};
    map[matchId] = detail;
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota issues
  }
}

export function loadOfflineSnapshot(matchId: string): MatchDetailView | null {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, MatchDetailView>;
    return map[matchId] ?? null;
  } catch {
    return null;
  }
}

export const api = {
  signup(email: string, password: string, name: string) {
    return request<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },

  login(email: string, password: string) {
    return request<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  me(token: string) {
    return request<{ user: PublicUser }>('/api/auth/me', {}, token);
  },

  getAuthProviders() {
    return request<{ google: boolean; googleToken: boolean; demoAccounts?: boolean }>(
      '/api/auth/providers'
    );
  },

  exchangeGoogleCode(code: string) {
    return request<{ token: string; user: PublicUser }>('/api/auth/google/exchange', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  listMatches() {
    return request<{
      matches: MatchSummaryView[];
      cricketDataEnabled?: boolean;
      liveFeedLastSyncAt?: string | null;
    }>('/api/matches');
  },

  getMatch(matchId: string) {
    return request<{ match: MatchDetailView }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },

  getBallsSince(matchId: string, sinceSeq: number) {
    return request<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${sinceSeq}`
    );
  },

  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },

  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {},
      token
    );
  },

  submitPrediction(
    matchId: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    );
  },

  getChat(matchId: string) {
    return request<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },

  sendChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    );
  },

  askMatch(matchId: string, question: string, token?: string | null) {
    return request<AskResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      },
      token
    );
  },

  simulate(matchId: string, body: Record<string, unknown>, token: string) {
    return request<{ balls: BallRecord[]; match: MatchDetailView }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token
    );
  },

  syncLiveFeed(token: string) {
    return request<{ synced: number; hitsToday: number; hitsLimit: number }>(
      '/api/matches/live-feed/sync',
      { method: 'POST', body: JSON.stringify({}) },
      token
    );
  },

  createMatch(
    payload: {
      teamA: string;
      teamB: string;
      teamAShort?: string;
      teamBShort?: string;
      title?: string;
      venue?: string;
      oversLimit: number;
      battingFirst: 'teamA' | 'teamB';
      autoSimulate: boolean;
      teamABatters?: string;
      teamABowlers?: string;
      teamBBatters?: string;
      teamBBowlers?: string;
    },
    token: string
  ) {
    return request<{ match: MatchDetailView }>(
      '/api/matches',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    );
  },
};
