import assert from 'node:assert/strict';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createAppRuntime } from '../src/app.js';
import { SqliteMatchStore } from '../src/db/sqliteStore.js';

async function jsonReq(
  baseUrl: string,
  path: string,
  options: RequestInit = {},
  token?: string
) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string> | undefined),
    },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, body };
}

test('Full API & WebSocket contract verification', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: true,
      simulatorIntervalMs: 1200,
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
  });

  const port = await runtime.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  try {
    // 1. Health contract
    const health = await jsonReq(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');

    // 2. Auth signup & login & server-enforced roles (cannot self-assign admin)
    const signup = await jsonReq(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'rohitfan@example.com',
        password: 'Password123!',
        name: 'Rohit Fan',
        role: 'admin', // Attempted privilege escalation must be ignored!
      }),
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.body.token);
    assert.equal(signup.body.user.role, 'fan');
    const fanToken = signup.body.token as string;

    const fanLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'rohitfan@example.com', password: 'Password123!' }),
    });
    assert.equal(fanLogin.status, 200);
    assert.equal(fanLogin.body.user.role, 'fan');

    const adminLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: runtime.config.adminEmail,
        password: runtime.config.adminPassword,
      }),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.user.role, 'admin');
    const adminToken = adminLogin.body.token as string;

    // 3. Simulate endpoint is admin-only
    const unauthSim = await jsonReq(baseUrl, '/api/matches/ipl-classic/simulate', {
      method: 'POST',
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(unauthSim.status, 401);

    const fanSim = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/simulate',
      { method: 'POST', body: JSON.stringify({ count: 1 }) },
      fanToken
    );
    assert.equal(fanSim.status, 403);

    // 4. Matches & replay endpoint
    const matchesRes = await jsonReq(baseUrl, '/api/matches');
    assert.equal(matchesRes.status, 200);
    assert.ok(matchesRes.body.matches.some((m: any) => m.id === 'demo'));
    assert.ok(matchesRes.body.matches.some((m: any) => m.id === 'ipl-classic'));

    const demoBalls = await jsonReq(baseUrl, '/api/matches/demo/balls?since=5');
    assert.equal(demoBalls.status, 200);
    assert.ok(demoBalls.body.balls.every((b: any) => b.seq > 5));

    // 5. Predictions: lock on start, no duplicate, exact + adjacent scoring, leaderboard
    // On ipl-classic (0 balls so far), Over 1 is open
    const fan2Signup = await jsonReq(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan2@example.com',
        password: 'Password123!',
        name: 'Virat Fan',
      }),
    });
    const fan2Token = fan2Signup.body.token as string;

    const pred1 = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }) },
      fanToken
    );
    assert.equal(pred1.status, 201);

    // Duplicate prediction by same fan for same over must fail
    const dupPred = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }) },
      fanToken
    );
    assert.equal(dupPred.status, 409);

    // Second fan picks 0-5 for Over 1
    const pred2 = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }) },
      fan2Token
    );
    assert.equal(pred2.status, 201);

    // Simulate 1st ball of Over 1 (4 runs) -> Over 1 is now LOCKED
    const simBall1 = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/simulate',
      { method: 'POST', body: JSON.stringify({ runsOffBat: 4 }) },
      adminToken
    );
    assert.equal(simBall1.status, 200);

    // Third fan tries to predict Over 1 after it started -> locked!
    const fan3Signup = await jsonReq(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan3@example.com',
        password: 'Password123!',
        name: 'Late Fan',
      }),
    });
    const latePred = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/predictions',
      { method: 'POST', body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }) },
      fan3Signup.body.token
    );
    assert.equal(latePred.status, 409);

    // Simulate 5 more legal balls (1 run each = +5, total 9 runs in Over 1 -> bucket 6-10!)
    for (let i = 0; i < 5; i++) {
      await jsonReq(
        baseUrl,
        '/api/matches/ipl-classic/simulate',
        { method: 'POST', body: JSON.stringify({ runsOffBat: 1 }) },
        adminToken
      );
    }

    const lb = await jsonReq(baseUrl, '/api/matches/ipl-classic/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.body.leaderboard.length, 2);
    assert.equal(lb.body.leaderboard[0].name, 'Rohit Fan');
    assert.equal(lb.body.leaderboard[0].points, 10); // exact hit 6-10
    assert.equal(lb.body.leaderboard[1].name, 'Virat Fan');
    assert.equal(lb.body.leaderboard[1].points, 3); // adjacent hit 0-5

    // 6. Fan Chat: AI moderation (422) + rate limit (5 per 10s -> 6th is 429)
    const abuseRes = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/chat',
      { method: 'POST', body: JSON.stringify({ text: 'Fuck this team, idiots' }) },
      fanToken
    );
    assert.equal(abuseRes.status, 422);

    for (let i = 1; i <= 5; i++) {
      const okChat = await jsonReq(
        baseUrl,
        '/api/matches/ipl-classic/chat',
        { method: 'POST', body: JSON.stringify({ text: `Great shot #${i}!` }) },
        fanToken
      );
      assert.equal(okChat.status, 201);
    }
    const rateLimited = await jsonReq(
      baseUrl,
      '/api/matches/ipl-classic/chat',
      { method: 'POST', body: JSON.stringify({ text: 'Message 6 too fast' }) },
      fanToken
    );
    assert.equal(rateLimited.status, 429);

    // 7. Ask the match (grounded + refusal)
    const askTop = await jsonReq(baseUrl, '/api/matches/ipl-classic/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(askTop.status, 200);
    assert.equal(askTop.body.refused, false);
    assert.match(askTop.body.answer, /runs/i);

    const askOut = await jsonReq(baseUrl, '/api/matches/ipl-classic/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What is Virat Kohli career ODI average?' }),
    });
    assert.equal(askOut.status, 200);
    assert.equal(askOut.body.refused, true);

    // 8. Verify always-live demo match ticks automatically within < 3 seconds via WebSocket
    const receivedDemoBall = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No live demo ball within 2.5s')), 2500);
      const ws = new WebSocket(`${wsBase}/ws?matchId=demo`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          clearTimeout(timer);
          ws.close();
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    assert.equal(receivedDemoBall.type, 'ball');
    assert.equal(typeof receivedDemoBall.seq, 'number');
  } finally {
    await runtime.stop();
  }
});

test('G2 Innings end emits 3-highlight AI summary and looping demo keeps monotonic seq', async () => {
  const store = new SqliteMatchStore(':memory:');
  const runtime = await createAppRuntime({
    store,
    config: {
      enableSimulator: false,
      llmProvider: 'local',
      cricketDataApiKey: null,
      redisUrl: null,
    },
  });
  // Create a crisp 1-over looping match to verify Innings 1 -> G2 summary -> Innings 2 -> Cycle 2 monotonic seq
  await store.ensureMatchExists({
    id: 'mini-loop',
    title: 'Mini Loop T1',
    teamA: 'India Blues',
    teamB: 'Australia Golds',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    venue: 'Test Ground',
    oversLimit: 1,
    status: 'live',
    currentCycle: 1,
    currentInnings: 1,
    lastSeq: 0,
    battingTeam: 'India Blues',
    bowlingTeam: 'Australia Golds',
    innings1Team: 'India Blues',
    innings2Team: 'Australia Golds',
    autoSimulate: false,
    loopForever: true,
    winner: null,
    resultText: null,
  });

  const port = await runtime.start(0);
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=mini-loop&since=0`;

  try {
    const ws = new WebSocket(wsUrl);
    const events: any[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        events.push(msg);
        if (msg.type === 'sync') resolve();
      });
      ws.on('error', reject);
    });

    // Bowl 6 balls of Innings 1 (6 x 1 run = 6) -> ends Innings 1, triggers G2 summary
    for (let i = 0; i < 6; i++) {
      await runtime.simulator.simulateSingleBall('mini-loop', { runsOffBat: 1 });
    }

    // Bowl 6 balls of Innings 2 (6 x 0 runs = 0) -> ends Innings 2 (India Blues win)
    for (let i = 0; i < 6; i++) {
      await runtime.simulator.simulateSingleBall('mini-loop', { runsOffBat: 0 });
    }

    // Next ball should automatically roll into Cycle 2 while strictly incrementing seq to 13!
    const cycle2Result = await runtime.simulator.simulateSingleBall('mini-loop', { runsOffBat: 4 });
    assert.equal(cycle2Result.cycleResetTo, 2);
    assert.equal(cycle2Result.ball.seq, 13);
    assert.equal(cycle2Result.match.currentCycle, 2);
    assert.equal(cycle2Result.match.runs, 4);

    // Wait briefly for async G2 innings summary WS events
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Expected innings_summary events')), 1500);
      const iv = setInterval(() => {
        const summaries = events.filter((e) => e.type === 'innings_summary');
        if (summaries.length >= 2) {
          clearTimeout(timer);
          clearInterval(iv);
          resolve();
        }
      }, 20);
    });

    ws.close();
    const ballSeqs = events.filter((e) => e.type === 'ball').map((e) => e.seq);
    assert.deepEqual(ballSeqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

    const inn1Summary = events.find((e) => e.type === 'innings_summary' && e.summary.innings === 1);
    assert.ok(inn1Summary);
    assert.equal(inn1Summary.summary.highlights.length, 3);
  } finally {
    await runtime.stop();
  }
});
