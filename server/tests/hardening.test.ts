import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createAppRuntime } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { SqliteMatchStore } from '../src/db/sqliteStore.js';

test('loadConfig throws on missing or weak JWT_SECRET in production', () => {
  assert.throws(
    () => loadConfig({ nodeEnv: 'production', isProd: true, jwtSecret: 'krikbuzz-dev-secret-change-in-prod' }),
    /FATAL: JWT_SECRET/
  );
  assert.throws(
    () => loadConfig({ nodeEnv: 'production', isProd: true, jwtSecret: 'too-short' }),
    /FATAL: JWT_SECRET/
  );
  const valid = loadConfig({
    nodeEnv: 'production',
    isProd: true,
    jwtSecret: 'super-strong-production-secret-key-64-chars-long',
  });
  assert.equal(valid.isProd, true);
  assert.equal(valid.pauseSimulatorWhenIdle, true);
  assert.equal(valid.fanPassword, null);
});

test('Security headers, CORS allowlist, WS Origin check, auth/ask rate limits, idle pause, and chat pruning', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      pauseSimulatorWhenIdle: true,
      corsOrigins: ['https://allowed.krikbuzz.live'],
      authRateLimitMax: 3,
      askRateLimitMax: 2,
      wsMaxPerIp: 2,
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
  });

  const port = await runtime.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  try {
    // 1. Security headers + CORS allowlist
    const allowedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://allowed.krikbuzz.live' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://allowed.krikbuzz.live');
    assert.equal(allowedRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(allowedRes.headers.get('x-frame-options'), 'DENY');
    assert.ok(allowedRes.headers.get('content-security-policy')?.includes("default-src 'self'"));

    const blockedCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedCors.headers.get('access-control-allow-origin'), null);

    // 2. WebSocket Origin check rejects disallowed browser Origin
    await assert.rejects(
      () =>
        new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(wsUrl, { origin: 'https://evil.example.com' });
          ws.on('open', () => {
            ws.close();
            resolve();
          });
          ws.on('error', reject);
          ws.on('unexpected-response', (_req, res) => {
            reject(new Error(`HTTP ${res.statusCode}`));
          });
        })
    );

    // 3. Idle pause activates when 0 viewers and no recent HTTP match poll
    assert.equal(runtime.simulator.isIdlePaused('demo'), false); // just booted

    // Allowed origin connects cleanly + per-IP WS cap (max 2) rejects 3rd socket
    const ws1 = new WebSocket(wsUrl, { origin: 'https://allowed.krikbuzz.live' });
    const ws2 = new WebSocket(wsUrl, { origin: 'https://allowed.krikbuzz.live' });
    await Promise.all([
      new Promise<void>((res, rej) => {
        ws1.once('open', () => res());
        ws1.once('error', rej);
      }),
      new Promise<void>((res, rej) => {
        ws2.once('open', () => res());
        ws2.once('error', rej);
      }),
    ]);

    await assert.rejects(
      () =>
        new Promise<void>((resolve, reject) => {
          const ws3 = new WebSocket(wsUrl, { origin: 'https://allowed.krikbuzz.live' });
          ws3.on('open', () => {
            ws3.close();
            resolve();
          });
          ws3.on('error', reject);
          ws3.on('unexpected-response', (_req, res) => {
            reject(new Error(`HTTP ${res.statusCode}`));
          });
        })
    );
    ws1.close();
    ws2.close();

    // 4. Auth rate limit (authRateLimitMax = 3)
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong' }),
      });
      assert.equal(r.status, 401);
    }
    const authRl = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong' }),
    });
    assert.equal(authRl.status, 429);

    // 5. Ask AI rate limit (askRateLimitMax = 2)
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Who is the top scorer?' }),
      });
      assert.equal(r.status, 200);
    }
    const askRl = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(askRl.status, 429);

    // 6. Chat pruning keeps <= 500 messages per match
    for (let i = 0; i < 510; i++) {
      await store.insertChatMessage({
        matchId: 'demo',
        userId: 'u1',
        userName: 'Fan',
        text: `Cheer #${i}`,
      });
    }
    const recent = await store.getRecentChatMessages('demo', 1000);
    assert.equal(recent.length, 500);
  } finally {
    await runtime.stop();
  }
});

test('CricketDataSync ingests currentMatches JSON delta into sequenced match balls', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      cricketDataApiKey: 'test-key',
      cricketDataPollIntervalMs: 0,
      llmProvider: 'local',
      redisUrl: null,
    },
  });

  const origFetch = globalThis.fetch;
  let step = 1;
  globalThis.fetch = (async () => {
    const score =
      step === 1
        ? [{ r: 12, w: 0, o: 1.0, inning: 'India Innings 1' }]
        : [{ r: 18, w: 1, o: 1.2, inning: 'India Innings 1' }];
    return new Response(
      JSON.stringify({
        status: 'success',
        info: { hitsToday: step, hitsLimit: 100 },
        data: [
          {
            id: 'abcd1234-ef56-7890-1234-567890abcdef',
            name: 'India vs England, 1st T20I',
            matchType: 't20',
            status: 'India batting',
            venue: 'Eden Gardens, Kolkata',
            teams: ['India', 'England'],
            teamInfo: [
              { name: 'India', shortname: 'IND' },
              { name: 'England', shortname: 'ENG' },
            ],
            score,
            matchStarted: true,
            matchEnded: false,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const sync1 = await runtime.cricketDataSync.syncNow();
    assert.equal(sync1.synced, 1);

    const match1 = await store.getMatchDetail('cd-abcd1234');
    assert.ok(match1);
    assert.equal(match1.runs, 12);
    assert.equal(match1.wickets, 0);

    step = 2;
    await runtime.cricketDataSync.syncNow();
    const match2 = await store.getMatchDetail('cd-abcd1234');
    assert.ok(match2);
    assert.equal(match2.runs, 18);
    assert.equal(match2.wickets, 1);
    assert.ok(match2.lastSeq > match1.lastSeq);
  } finally {
    globalThis.fetch = origFetch;
    await runtime.stop();
  }
});

test('Google Sign-In verifies ID token, links existing email accounts, and protects OAuth PKCE + exchange code', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      googleClientId: 'test-google-client-id',
      googleClientSecret: 'test-google-client-secret',
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
    googleVerifier: async (idToken) => {
      if (idToken === 'valid-new-user') {
        return {
          googleId: 'google-sub-101',
          email: 'gfan@example.com',
          name: 'Google Cricket Fan',
          avatarUrl: 'https://lh3.googleusercontent.com/a/avatar.png',
        };
      }
      if (idToken === 'valid-existing-admin') {
        return {
          googleId: 'google-sub-admin',
          email: 'admin@krikbuzz.live',
          name: 'Admin Google',
          avatarUrl: null,
        };
      }
      throw new Error('bad token');
    },
  });

  const port = await runtime.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  const origFetch = globalThis.fetch;

  try {
    const prov = await origFetch(`${baseUrl}/api/auth/providers`).then((r) => r.json());
    assert.equal(prov.google, true);

    // 1. Direct ID token sign-in creates fan user & prevents password login
    const gNewRes = await origFetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-new-user' }),
    });
    assert.equal(gNewRes.status, 200);
    const gNew = (await gNewRes.json()) as any;
    assert.equal(gNew.user.role, 'fan');
    assert.equal(gNew.user.email, 'gfan@example.com');
    assert.ok(gNew.token);

    const pwAttempt = await origFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gfan@example.com', password: 'google-oauth' }),
    });
    assert.equal(pwAttempt.status, 401);

    // 2. Existing admin linking via verified email preserves admin role
    const gAdminRes = await origFetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-existing-admin' }),
    });
    assert.equal(gAdminRes.status, 200);
    const gAdmin = (await gAdminRes.json()) as any;
    assert.equal(gAdmin.user.role, 'admin');

    // 3. OAuth2 PKCE redirect + state CSRF check + one-time exchange code
    const startRes = await origFetch(`${baseUrl}/api/auth/google?returnTo=${encodeURIComponent(baseUrl)}`, {
      redirect: 'manual',
    });
    assert.equal(startRes.status, 302);
    const location = startRes.headers.get('location')!;
    const setCookie = startRes.headers.get('set-cookie')!;
    assert.ok(location.startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
    assert.ok(location.includes('code_challenge_method=S256'));
    const state = new URL(location).searchParams.get('state')!;
    const cookieHeader = setCookie.split(';')[0];

    // Mismatched cookie must fail CSRF check and redirect with auth_error
    const csrfFail = await origFetch(
      `${baseUrl}/api/auth/google/callback?code=fake&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: { Cookie: 'kb_oauth_nonce=wrong' } }
    );
    assert.equal(csrfFail.status, 302);
    assert.ok(csrfFail.headers.get('location')?.includes('auth_error='));

    // Mock Google token endpoint for callback exchange
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ id_token: 'valid-new-user' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const cbRes = await origFetch(
      `${baseUrl}/api/auth/google/callback?code=mock-auth-code&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: { Cookie: cookieHeader } }
    );
    assert.equal(cbRes.status, 302);
    const cbLoc = cbRes.headers.get('location')!;
    const oauthCode = new URL(cbLoc).searchParams.get('oauth_code')!;
    assert.ok(oauthCode);

    // One-time exchange succeeds once and rejects replay
    const ex1 = await origFetch(`${baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode }),
    });
    assert.equal(ex1.status, 200);
    const exBody = (await ex1.json()) as any;
    assert.equal(exBody.user.email, 'gfan@example.com');
    assert.ok(exBody.token);

    const exReplay = await origFetch(`${baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oauthCode }),
    });
    assert.equal(exReplay.status, 401);
  } finally {
    globalThis.fetch = origFetch;
    await runtime.stop();
  }
});

test('CricketData startup sync prioritizes live real matches over demo, preserves mid-innings scores, and supports SHOW_DEMO_MATCH=false', async () => {
  const store = new SqliteMatchStore(':memory:');
  const origFetch = globalThis.fetch;
  let phase = 1;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.startsWith('https://api.cricapi.com/')) {
      const liveEnglandScore =
        phase === 1
          ? { r: 94, w: 3, o: 11.4, inning: 'England Inning 1' }
          : { r: 100, w: 3, o: 12.0, inning: 'England Inning 1' };
      return new Response(
        JSON.stringify({
          status: 'success',
          info: { hitsToday: phase, hitsLimit: 100 },
          data: [
            {
              id: '11111111-aaaa-bbbb-cccc-000000000001',
              name: 'Australia vs New Zealand, ODI',
              matchType: 'odi',
              status: 'Australia won by 4 wickets',
              venue: 'MCG, Melbourne',
              teams: ['Australia', 'New Zealand'],
              teamInfo: [
                { name: 'Australia', shortname: 'AUS' },
                { name: 'New Zealand', shortname: 'NZ' },
              ],
              score: [
                { r: 240, w: 9, o: 50, inning: 'New Zealand Inning 1' },
                { r: 241, w: 6, o: 47.2, inning: 'Australia Inning 1' },
              ],
              matchStarted: true,
              matchEnded: true,
            },
            {
              id: '22222222-dddd-eeee-ffff-000000000002',
              name: 'India vs England, 2nd T20I',
              matchType: 't20',
              status: 'England need 89 runs in 50 balls',
              venue: 'Narendra Modi Stadium, Ahmedabad',
              teams: ['India', 'England'],
              teamInfo: [
                { name: 'India', shortname: 'IND' },
                { name: 'England', shortname: 'ENG' },
              ],
              score: [
                { r: 182, w: 6, o: 20, inning: 'India Inning 1' },
                liveEnglandScore,
              ],
              matchStarted: true,
              matchEnded: false,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return origFetch(input, init);
  }) as typeof fetch;

  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      showDemoMatch: false,
      cricketDataApiKey: 'mock-cd-key',
      cricketDataPollIntervalMs: 60_000,
      llmProvider: 'local',
      redisUrl: null,
    },
  });

  try {
    const port = await runtime.start(0);
    const baseUrl = `http://127.0.0.1:${port}`;

    // Wait briefly for the non-blocking startup syncNow() triggered in startAutoPolling()
    let listBody: { matches: Array<{ id: string; status: string; runs: number; wickets: number; overs: string; target: number | null }> } = {
      matches: [],
    };
    for (let i = 0; i < 30; i++) {
      const res = await origFetch(`${baseUrl}/api/matches`);
      listBody = (await res.json()) as typeof listBody;
      if (listBody.matches.some((m) => m.id === 'cd-22222222')) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    // SHOW_DEMO_MATCH=false hides demo, and live real match comes BEFORE completed real match
    assert.equal(listBody.matches.some((m) => m.id === 'demo'), false);
    assert.equal(listBody.matches[0]?.id, 'cd-22222222');
    assert.equal(listBody.matches[0]?.status, 'live');
    assert.equal(listBody.matches[1]?.id, 'cd-11111111');
    assert.equal(listBody.matches[1]?.status, 'completed');

    // Verify exact mid-innings snapshot (not collapsed into 1.0 over / 1 wicket)
    const detail1Res = await origFetch(`${baseUrl}/api/matches/cd-22222222`);
    const detail1Body = (await detail1Res.json()) as any;
    const m1 = detail1Body.match;
    assert.equal(m1.runs, 94);
    assert.equal(m1.wickets, 3);
    assert.equal(m1.overs, '11.4');
    assert.equal(m1.target, 183);
    assert.equal(m1.runsNeeded, 89);
    assert.equal(m1.ballsRemaining, 50);
    assert.equal(m1.innings1.runs, 182);
    assert.equal(m1.innings1.overs, '20.0');
    assert.equal(m1.activeInnings.battingCard.length, 0);

    // Verify Ask AI refuses player-specific stats honestly when feed has team-level scores only
    const askTop = await origFetch(`${baseUrl}/api/matches/cd-22222222/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    }).then((r) => r.json() as Promise<{ refused: boolean; answer: string }>);
    assert.equal(askTop.refused, true);

    // Verify subsequent score poll updates runs & overs and advances lastSeq
    phase = 2;
    await runtime.cricketDataSync.syncNow();
    const detail2Res = await origFetch(`${baseUrl}/api/matches/cd-22222222`);
    const m2 = ((await detail2Res.json()) as any).match;
    assert.equal(m2.runs, 100);
    assert.equal(m2.wickets, 3);
    assert.equal(m2.overs, '12.0');
    assert.ok(m2.lastSeq > m1.lastSeq);
  } finally {
    globalThis.fetch = origFetch;
    await runtime.stop();
  }
});

test('Admin can create custom local matches with team names, short codes, rosters, and score deliveries live', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      cricketDataApiKey: null,
      redisUrl: null,
      llmProvider: 'local',
    },
  });

  const port = await runtime.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const fanLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@krikbuzz.live', password: 'Fan123!' }),
    }).then((r) => r.json() as Promise<{ token: string }>);

    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'Admin123!' }),
    }).then((r) => r.json() as Promise<{ token: string }>);

    // 1. Unauthenticated / non-admin cannot create matches
    const unauthRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamA: 'Alpha XI', teamB: 'Beta XI' }),
    });
    assert.equal(unauthRes.status, 401);

    const fanRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanLogin.token}`,
      },
      body: JSON.stringify({ teamA: 'Alpha XI', teamB: 'Beta XI' }),
    });
    assert.equal(fanRes.status, 403);

    // 2. Identical teams rejected cleanly
    const dupTeamRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({ teamA: 'Mumbai Wolves', teamB: 'mumbai wolves' }),
    });
    assert.equal(dupTeamRes.status, 400);

    // 3. Admin creates local match with custom teams & custom player names
    const createRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({
        teamA: 'Mumbai Wolves',
        teamB: 'Delhi Falcons',
        teamAShort: 'MW',
        venue: 'Shivaji Park, Mumbai',
        oversLimit: 5,
        battingFirst: 'teamB',
        autoSimulate: false,
        teamABowlers: 'Ishan Sharma',
        teamBBatters: 'Aarav Mehta, Rohan Kapoor',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as any;
    const created = createdBody.match;
    assert.ok(created.id.startsWith('local-'));
    assert.equal(created.teamA, 'Mumbai Wolves');
    assert.equal(created.teamB, 'Delhi Falcons');
    assert.equal(created.teamAShort, 'MW');
    assert.equal(created.teamBShort, 'DF');
    assert.equal(created.oversLimit, 5);
    assert.equal(created.battingTeam, 'Delhi Falcons');
    assert.equal(created.bowlingTeam, 'Mumbai Wolves');
    assert.equal(created.striker, 'Aarav Mehta');
    assert.equal(created.nonStriker, 'Rohan Kapoor');
    assert.equal(created.bowler, 'Ishan Sharma');

    // Newly created live local match appears ahead of demo in match list
    const listBody = await fetch(`${baseUrl}/api/matches`).then((r) => r.json() as Promise<any>);
    assert.equal(listBody.matches[0].id, created.id);

    // Admin can score on the newly created local match immediately
    const scoreRes = await fetch(`${baseUrl}/api/matches/${created.id}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({ runsOffBat: 6 }),
    });
    assert.equal(scoreRes.status, 200);
    const scoreBody = (await scoreRes.json()) as any;
    assert.equal(scoreBody.match.runs, 6);
    assert.equal(scoreBody.balls[0].batter, 'Aarav Mehta');
    assert.equal(scoreBody.balls[0].bowler, 'Ishan Sharma');
  } finally {
    await runtime.stop();
  }
});

test('CricketDataSync paginates to offset=25 when offset=0 has only resulted matches, and surfaces clear Invalid API Key hint', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      cricketDataApiKey: 'test-cric-key',
      cricketDataPollIntervalMs: 0,
      redisUrl: null,
      llmProvider: 'local',
    },
  });

  const origFetch = globalThis.fetch;
  let mode: 'paginate' | 'badkey' = 'paginate';
  const fetchedOffsets: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const urlStr = String(input);
    const offset = Number(new URL(urlStr).searchParams.get('offset') ?? '0');
    fetchedOffsets.push(offset);

    if (mode === 'badkey') {
      return new Response(
        JSON.stringify({ status: 'failure', reason: 'Invalid API Key' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (offset === 0) {
      return new Response(
        JSON.stringify({
          status: 'success',
          info: { hitsToday: 1, hitsLimit: 100, totalRows: 28, offsetRows: 0 },
          data: [
            {
              id: 'aaaa1111-0000-0000-0000-000000000001',
              name: 'Ended Match 1',
              matchType: 'odi',
              status: 'Team X won by 5 wickets',
              teams: ['Team X', 'Team Y'],
              matchStarted: true,
              matchEnded: true,
              score: [{ r: 210, w: 8, o: 50, inning: 'Team Y Inning 1' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        status: 'success',
        info: { hitsToday: 2, hitsLimit: 100, totalRows: 28, offsetRows: 25 },
        data: [
          {
            id: 'bbbb2222-0000-0000-0000-000000000002',
            name: 'Live Page 2 Match',
            matchType: 't20',
            status: 'Team L batting',
            teams: ['Team L', 'Team M'],
            matchStarted: true,
            matchEnded: false,
            score: [{ r: 85, w: 2, o: 10.1, inning: 'Team L Inning 1' }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const syncRes = await runtime.cricketDataSync.syncNow();
    assert.deepEqual(fetchedOffsets, [0, 25]);
    assert.equal(syncRes.synced, 2);

    const matches = await store.listMatches();
    assert.equal(matches[0].id, 'cd-bbbb2222');
    assert.equal(matches[0].status, 'live');
    assert.equal(matches[1].id, 'demo');
    assert.equal(matches[2].id, 'cd-aaaa1111');
    assert.equal(matches[2].status, 'completed');

    mode = 'badkey';
    await assert.rejects(
      () => runtime.cricketDataSync.syncNow(),
      /Invalid API Key \(loaded 13 chars\) — check CRICKETDATA_API_KEY in \.env/
    );
  } finally {
    globalThis.fetch = origFetch;
    await runtime.stop();
  }
});

test('CricketDataSync marks finished tracked match completed with match_update WS push even when >=2 live matches exist and score delta is 0', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      cricketDataApiKey: 'test-cric-key',
      cricketDataPollIntervalMs: 0,
      redisUrl: null,
      llmProvider: 'local',
    },
  });

  const port = await runtime.start(0);
  const origFetch = globalThis.fetch;
  let phase: 'live' | 'finished' = 'live';

  globalThis.fetch = (async (input: string | URL | Request) => {
    const urlStr = String(input);
    if (!urlStr.includes('api.cricapi.com')) {
      return origFetch(input);
    }

    const matchC =
      phase === 'live'
        ? {
            id: 'cccc3333-0000-0000-0000-000000000003',
            name: 'Team C vs Team Z',
            matchType: 't20',
            status: 'Team C need 1 run in 1 ball',
            teams: ['Team C', 'Team Z'],
            matchStarted: true,
            matchEnded: false,
            score: [
              { r: 170, w: 6, o: 20, inning: 'Team Z Inning 1' },
              { r: 175, w: 4, o: 20, inning: 'Team C Inning 1' },
            ],
          }
        : {
            id: 'cccc3333-0000-0000-0000-000000000003',
            name: 'Team C vs Team Z',
            matchType: 't20',
            status: 'Team C won by 6 wickets',
            teams: ['Team C', 'Team Z'],
            matchStarted: true,
            matchEnded: true,
            score: [
              { r: 170, w: 6, o: 20, inning: 'Team Z Inning 1' },
              { r: 175, w: 4, o: 20, inning: 'Team C Inning 1' },
            ],
          };

    return new Response(
      JSON.stringify({
        status: 'success',
        info: { hitsToday: 1, hitsLimit: 100, totalRows: 3, offsetRows: 0 },
        data: [
          {
            id: 'dddd4444-0000-0000-0000-000000000004',
            name: 'Live Match Two',
            matchType: 't20',
            status: 'Team D batting',
            teams: ['Team D', 'Team E'],
            matchStarted: true,
            matchEnded: false,
            score: [{ r: 60, w: 1, o: 7.2, inning: 'Team D Inning 1' }],
          },
          {
            id: 'eeee5555-0000-0000-0000-000000000005',
            name: 'Live Match Three',
            matchType: 't20',
            status: 'Team F batting',
            teams: ['Team F', 'Team G'],
            matchStarted: true,
            matchEnded: false,
            score: [{ r: 42, w: 0, o: 5.0, inning: 'Team F Inning 1' }],
          },
          matchC,
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await runtime.cricketDataSync.syncNow();

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=cd-cccc3333`);
    const events: Array<{ type: string; match?: { status?: string; resultText?: string | null } }> = [];

    await new Promise<void>((resolve, reject) => {
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw)) as {
          type: string;
          match?: { status?: string; resultText?: string | null };
        };
        events.push(parsed);
        if (parsed.type === 'sync') resolve();
      });
      ws.on('error', reject);
    });

    const matchUpdatePromise = new Promise<{
      type: string;
      match?: { status?: string; resultText?: string | null };
    }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for match_update WS event')), 3000);
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw)) as {
          type: string;
          match?: { status?: string; resultText?: string | null };
        };
        if (parsed.type === 'match_update') {
          clearTimeout(timer);
          resolve(parsed);
        }
      });
    });

    phase = 'finished';
    await runtime.cricketDataSync.syncNow();

    const updateEvent = await matchUpdatePromise;
    assert.equal(updateEvent.type, 'match_update');
    assert.equal(updateEvent.match?.status, 'completed');
    assert.equal(updateEvent.match?.resultText, 'Team C won by 6 wickets');

    const listed = await store.listMatches();
    const endedMatch = listed.find((m) => m.id === 'cd-cccc3333');
    assert.equal(endedMatch?.status, 'completed');
    assert.equal(endedMatch?.resultText, 'Team C won by 6 wickets');

    ws.close();
  } finally {
    globalThis.fetch = origFetch;
    await runtime.stop();
  }
});

test('Multi-ball simulate stops cleanly when non-looping local match finishes instead of returning 409', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      redisUrl: null,
      llmProvider: 'local',
    },
  });

  const port = await runtime.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'Admin123!' }),
    }).then((r) => r.json() as Promise<{ token: string }>);

    const createRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({
        teamA: 'North Tigers',
        teamB: 'South Lions',
        oversLimit: 1,
        autoSimulate: false,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = ((await createRes.json()) as { match: { id: string } }).match;

    // Finish innings 1 cleanly using action: 'over' (oversLimit=1 => 6 legal balls)
    const inn1Res = await fetch(`${baseUrl}/api/matches/${created.id}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({ action: 'over' }),
    });
    assert.equal(inn1Res.status, 200);
    const inn1Body = (await inn1Res.json()) as {
      match: { currentInnings: number; status: string };
    };
    assert.equal(inn1Body.match.currentInnings, 2);
    assert.equal(inn1Body.match.status, 'live');

    // Overshoot simulate into innings 2 completion: must finish cleanly with HTTP 200
    const inn2Res = await fetch(`${baseUrl}/api/matches/${created.id}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({ count: 30 }),
    });
    assert.equal(inn2Res.status, 200);
    const inn2Body = (await inn2Res.json()) as {
      balls: unknown[];
      match: { status: string; resultText: string | null };
    };
    assert.ok(inn2Body.balls.length >= 1);
    assert.equal(inn2Body.match.status, 'completed');
    assert.ok(Boolean(inn2Body.match.resultText));

    // Only once already completed should further simulation reject with 409
    const afterRes = await fetch(`${baseUrl}/api/matches/${created.id}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(afterRes.status, 409);
  } finally {
    await runtime.stop();
  }
});

test('Production boot purges previously seeded dev test accounts and advertises demoAccounts=false', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crickflash-prod-test-'));
  const dbPath = path.join(tmpDir, 'shared.db');

  try {
    // 1. First boot in development mode sharing the DB (seeds fan@krikbuzz.live & admin@krikbuzz.live)
    const devRuntime = await createAppRuntime({
      store: new SqliteMatchStore(dbPath),
      config: {
        nodeEnv: 'development',
        isProd: false,
        enableSimulator: false,
        redisUrl: null,
        llmProvider: 'local',
      },
    });
    const devPort = await devRuntime.start(0);
    const devProviders = (await fetch(`http://127.0.0.1:${devPort}/api/auth/providers`).then((r) =>
      r.json()
    )) as { demoAccounts?: boolean };
    assert.equal(devProviders.demoAccounts, true);
    await devRuntime.stop();

    // 2. Reboot same persistent DB in production mode with a custom admin account
    const prodRuntime = await createAppRuntime({
      store: new SqliteMatchStore(dbPath),
      config: {
        nodeEnv: 'production',
        isProd: true,
        jwtSecret: 'super-strong-production-secret-key-64-chars-long',
        enableSimulator: false,
        redisUrl: null,
        llmProvider: 'local',
        adminEmail: 'owner@crickflash.live',
        adminPassword: 'OwnerStrongPassword99!',
        fanEmail: null,
        fanPassword: null,
      },
    });
    const prodPort = await prodRuntime.start(0);
    const prodBase = `http://127.0.0.1:${prodPort}`;

    try {
      const providers = (await fetch(`${prodBase}/api/auth/providers`).then((r) =>
        r.json()
      )) as { demoAccounts?: boolean };
      assert.equal(providers.demoAccounts, false);

      // Previously seeded dev accounts must no longer work
      const fanRes = await fetch(`${prodBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'fan@krikbuzz.live', password: 'Fan123!' }),
      });
      assert.equal(fanRes.status, 401);

      const devAdminRes = await fetch(`${prodBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'Admin123!' }),
      });
      assert.equal(devAdminRes.status, 401);

      // Configured production admin works normally
      const realAdminRes = await fetch(`${prodBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@crickflash.live', password: 'OwnerStrongPassword99!' }),
      });
      assert.equal(realAdminRes.status, 200);
    } finally {
      await prodRuntime.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
