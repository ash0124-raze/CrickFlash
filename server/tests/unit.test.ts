import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import {
  buildMatchFactSheet,
  bucketForRuns,
  computeInningsState,
  computeRunRate,
  formatOvers,
  scorePredictionBucket,
} from '../src/engine/cricket.js';
import { AiService } from '../src/services/aiService.js';
import { BallRecord, MatchDetailView } from '../src/types.js';

function makeBall(seq: number, partial: Partial<BallRecord> = {}): BallRecord {
  return {
    id: `b-${seq}`,
    matchId: 'test',
    cycle: 1,
    seq,
    innings: 1,
    over: 1,
    ballInOver: seq,
    isLegal: true,
    runsOffBat: 1,
    extras: 0,
    totalRuns: 1,
    extraType: null,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'driven to cover',
    commentary: null,
    teamRuns: seq,
    teamWickets: 0,
    legalBallsInnings: seq,
    overs: formatOvers(seq),
    runRate: 6,
    createdAt: new Date().toISOString(),
    ...partial,
  };
}

test('formatOvers and computeRunRate ignore illegal deliveries in over count', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');
  assert.equal(computeRunRate(18, 9), 12);
  assert.equal(computeRunRate(10, 0), 0);
});

test('computeInningsState accurately handles wides, noballs, wickets, and run rate', () => {
  const balls: BallRecord[] = [
    makeBall(1, { runsOffBat: 4, totalRuns: 4, batter: 'R. Sharma', nonStriker: 'S. Gill' }),
    makeBall(2, {
      runsOffBat: 0,
      extras: 1,
      totalRuns: 1,
      extraType: 'wide',
      isLegal: false,
      batter: 'R. Sharma',
      nonStriker: 'S. Gill',
    }),
    makeBall(3, {
      runsOffBat: 6,
      extras: 1,
      totalRuns: 7,
      extraType: 'noball',
      isLegal: false,
      batter: 'R. Sharma',
      nonStriker: 'S. Gill',
    }),
    makeBall(4, {
      runsOffBat: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: 'bowled',
      dismissedBatter: 'R. Sharma',
      batter: 'R. Sharma',
      nonStriker: 'S. Gill',
    }),
  ];

  const state = computeInningsState(1, 'India Blues', 'Australia Golds', balls, 10, null);
  assert.equal(state.runs, 12);
  assert.equal(state.wickets, 1);
  assert.equal(state.legalBalls, 2);
  assert.equal(state.overs, '0.2');
  assert.equal(state.runRate, 36);
  const sharma = state.battingCard.find((b) => b.name === 'R. Sharma');
  assert.ok(sharma);
  assert.equal(sharma.runs, 10); // 4 + 6 (wide not credited to batter)
  assert.equal(sharma.balls, 3); // wide doesn't count as ball faced; noball & legal ball do
  assert.equal(sharma.out, true);
});

test('scorePredictionBucket awards 10 for exact, 3 for adjacent, and 0 for far bucket', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');

  assert.deepEqual(scorePredictionBucket('0-5', 4), { actualBucket: '0-5', points: 10 });
  assert.deepEqual(scorePredictionBucket('6-10', 4), { actualBucket: '0-5', points: 3 });
  assert.deepEqual(scorePredictionBucket('11+', 4), { actualBucket: '0-5', points: 0 });
  assert.deepEqual(scorePredictionBucket('0-5', 8), { actualBucket: '6-10', points: 3 });
  assert.deepEqual(scorePredictionBucket('11+', 8), { actualBucket: '6-10', points: 3 });
  assert.deepEqual(scorePredictionBucket('6-10', 14), { actualBucket: '11+', points: 3 });
  assert.deepEqual(scorePredictionBucket('0-5', 14), { actualBucket: '11+', points: 0 });
});

test('AI moderation blocks abusive text and allows clean cricket banter', async () => {
  const ai = new AiService(loadConfig({ llmProvider: 'local' }));

  const clean = await ai.moderateChatMessage('What a yorker by Bumrah! Terrible shot choice though.');
  assert.equal(clean.allowed, true);

  const abusive1 = await ai.moderateChatMessage('Fuck you, you absolute piece of shit');
  assert.equal(abusive1.allowed, false);

  const abusive2 = await ai.moderateChatMessage('you are a stupid idiot');
  assert.equal(abusive2.allowed, false);
});

test('AI Ask-the-Match answers grounded stats accurately and refuses unanswerable questions', async () => {
  const ai = new AiService(loadConfig({ llmProvider: 'local' }));
  const balls = [
    makeBall(1, { runsOffBat: 4, totalRuns: 4, batter: 'V. Kohli', nonStriker: 'R. Sharma' }),
    makeBall(2, { runsOffBat: 6, totalRuns: 6, batter: 'V. Kohli', nonStriker: 'R. Sharma' }),
  ];
  const inn1 = computeInningsState(1, 'India Blues', 'Australia Golds', balls, 10, null);
  const detail: MatchDetailView = {
    id: 'demo',
    title: 'India Blues vs Australia Golds',
    teamA: 'India Blues',
    teamB: 'Australia Golds',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    venue: 'Wankhede Stadium, Mumbai',
    oversLimit: 10,
    status: 'live',
    currentCycle: 1,
    currentInnings: 1,
    battingTeam: 'India Blues',
    bowlingTeam: 'Australia Golds',
    runs: 10,
    wickets: 0,
    overs: '0.2',
    legalBalls: 2,
    runRate: 30,
    target: null,
    runsNeeded: null,
    ballsRemaining: 58,
    requiredRunRate: null,
    lastSeq: 2,
    currentOver: 1,
    nextPredictableOver: 2,
    autoSimulate: false,
    loopForever: false,
    winner: null,
    resultText: null,
    striker: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    innings1: inn1,
    innings2: null,
    activeInnings: inn1,
    recentBalls: balls,
    inningsSummaries: [],
  };

  const factSheet = buildMatchFactSheet(detail, balls);

  const topRes = await ai.answerMatchQuestion('Who is the top scorer?', factSheet);
  assert.equal(topRes.refused, false);
  assert.match(topRes.answer, /V\. Kohli/);
  assert.match(topRes.answer, /10 runs/);

  const refuseHistory = await ai.answerMatchQuestion('Who won the 2011 World Cup?', factSheet);
  assert.equal(refuseHistory.refused, true);

  const refuseWeather = await ai.answerMatchQuestion('What is the weather temperature at Wankhede?', factSheet);
  assert.equal(refuseWeather.refused, true);

  const refuseFuture = await ai.answerMatchQuestion('Who will win this match?', factSheet);
  assert.equal(refuseFuture.refused, true);

  const summary = await ai.generateInningsSummary(factSheet, 1);
  assert.equal(summary.highlights.length, 3);
});
