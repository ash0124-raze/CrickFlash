import {
  BallRecord,
  BattingStat,
  BowlingStat,
  CustomTeamRosters,
  InningsSummaryRecord,
  InningsSummarySnapshot,
  MatchDetailView,
  MatchFactSheet,
  MatchRecord,
  MatchSummaryView,
  PredictionBucket,
} from '../types.js';

export const TEAM_ROSTERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  'India Blues': {
    batters: [
      'R. Sharma',
      'S. Gill',
      'V. Kohli',
      'S. Yadav',
      'R. Pant',
      'H. Pandya',
      'R. Jadeja',
      'A. Patel',
      'K. Yadav',
      'J. Bumrah',
      'A. Singh',
    ],
    bowlers: ['J. Bumrah', 'A. Singh', 'H. Pandya', 'K. Yadav', 'A. Patel', 'R. Jadeja'],
  },
  'Australia Golds': {
    batters: [
      'T. Head',
      'M. Marsh',
      'S. Smith',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'J. Inglis',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'J. Hazlewood', 'P. Cummins', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  },
  'Mumbai Titans': {
    batters: [
      'I. Kishan',
      'R. Sharma',
      'S. Yadav',
      'T. Varma',
      'H. Pandya',
      'T. David',
      'N. Wadhera',
      'P. Chawla',
      'J. Bumrah',
      'G. Coetzee',
      'A. Madhwal',
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'A. Madhwal'],
  },
  'Chennai Kings': {
    batters: [
      'R. Gaikwad',
      'R. Ravindra',
      'A. Rahane',
      'D. Mitchell',
      'S. Dube',
      'M. Dhoni',
      'R. Jadeja',
      'S. Thakur',
      'D. Chahar',
      'M. Pathirana',
      'M. Theekshana',
    ],
    bowlers: ['D. Chahar', 'M. Pathirana', 'R. Jadeja', 'M. Theekshana', 'S. Thakur'],
  },
};

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actualRuns: number
): { actualBucket: PredictionBucket; points: number } {
  const actualBucket = bucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actualBucket));
  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function getRoster(
  teamName: string,
  customRosters?: CustomTeamRosters | null,
  shortName?: string
): { batters: string[]; bowlers: string[] } {
  const prefix = (shortName || teamName).replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'TM';
  const custom = customRosters?.[teamName];
  if (custom) {
    const batters = Array.from({ length: 11 }, (_, i) => custom.batters[i] || `${prefix} Batter ${i + 1}`);
    const rawBowlers = custom.bowlers.filter(Boolean);
    const bowlers = Array.from(
      { length: 5 },
      (_, i) => rawBowlers[i] || `${prefix} Bowler ${i + 1}`
    );
    return { batters, bowlers };
  }
  return (
    TEAM_ROSTERS[teamName] ?? {
      batters: Array.from({ length: 11 }, (_, i) => `${prefix} Batter ${i + 1}`),
      bowlers: Array.from({ length: 5 }, (_, i) => `${prefix} Bowler ${i + 1}`),
    }
  );
}

export interface InningsState extends InningsSummarySnapshot {
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  currentBowler: string;
  lastBowler: string | null;
}

export function computeInningsState(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  inningsBalls: BallRecord[],
  oversLimit: number,
  target: number | null,
  customRosters?: CustomTeamRosters | null,
  battingShort?: string,
  bowlingShort?: string
): InningsState {
  const roster = getRoster(battingTeam, customRosters, battingShort);
  const bowlingRoster = getRoster(bowlingTeam, customRosters, bowlingShort);

  const batterMap = new Map<string, BattingStat>();
  const ensureBatter = (name: string): BattingStat => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
        onStrike: false,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const bowlerMap = new Map<string, BowlingStat>();
  const ensureBowler = (name: string): BowlingStat => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        currentBowler: false,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  let striker = roster.batters[0];
  let nonStriker = roster.batters[1];
  let nextBatterIndex = 2;
  ensureBatter(striker);
  ensureBatter(nonStriker);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;
  const overTotals: Record<number, number> = {};
  const overStats = new Map<number, { bowler: string; legalBalls: number; bowlerRuns: number }>();

  let lastBallOver = 0;
  let lastBowler: string | null = null;

  for (const ball of inningsBalls) {
    ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    const bStat = batterMap.get(ball.batter)!;
    const bowlStat = ensureBowler(ball.bowler);

    runs += ball.totalRuns;
    extras += ball.extras;
    overTotals[ball.over] = (overTotals[ball.over] ?? 0) + ball.totalRuns;

    const oStat = overStats.get(ball.over) ?? { bowler: ball.bowler, legalBalls: 0, bowlerRuns: 0 };

    // Batting stats: wides don't count as balls faced; noballs & legal deliveries do
    if (ball.extraType !== 'wide') {
      bStat.balls += 1;
      bStat.runs += ball.runsOffBat;
      if (ball.runsOffBat === 4) {
        bStat.fours += 1;
        fours += 1;
      } else if (ball.runsOffBat === 6) {
        bStat.sixes += 1;
        sixes += 1;
      }
      bStat.strikeRate = bStat.balls > 0 ? Number(((bStat.runs * 100) / bStat.balls).toFixed(1)) : 0;
    }

    // Bowling stats: byes/legbyes don't count against bowler runs conceded
    const runsAgainstBowler =
      ball.extraType === 'bye' || ball.extraType === 'legbye' ? 0 : ball.totalRuns;
    bowlStat.runsConceded += runsAgainstBowler;
    oStat.bowlerRuns += runsAgainstBowler;

    if (ball.isLegal) {
      legalBalls += 1;
      bowlStat.legalBalls += 1;
      oStat.legalBalls += 1;
      bowlStat.overs = formatOvers(bowlStat.legalBalls);
    }

    if (oStat.legalBalls === 6 && oStat.bowlerRuns === 0) {
      bowlStat.maidens += 1;
    }
    overStats.set(ball.over, oStat);

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedBatter || ball.batter;
      const outStat = ensureBatter(outName);
      outStat.out = true;
      outStat.dismissal =
        ball.wicketType === 'bowled'
          ? `b ${ball.bowler}`
          : ball.wicketType === 'lbw'
          ? `lbw b ${ball.bowler}`
          : ball.wicketType === 'stumped'
          ? `st Keeper b ${ball.bowler}`
          : ball.wicketType === 'runout'
          ? `run out (${ball.bowler})`
          : `c Fielder b ${ball.bowler}`;

      if (ball.wicketType !== 'runout') {
        bowlStat.wickets += 1;
      }
    }

    bowlStat.economy =
      bowlStat.legalBalls > 0 ? Number(((bowlStat.runsConceded * 6) / bowlStat.legalBalls).toFixed(2)) : 0;

    // Derive next striker/nonStriker after this ball
    let curStriker = ball.batter;
    let curNonStriker = ball.nonStriker;

    if (ball.isWicket) {
      const dismissed = ball.dismissedBatter || ball.batter;
      const incoming = roster.batters[nextBatterIndex] ?? `Sub ${nextBatterIndex + 1}`;
      nextBatterIndex = Math.min(nextBatterIndex + 1, roster.batters.length);
      if (wickets < 10) {
        ensureBatter(incoming);
        if (dismissed === curStriker) {
          curStriker = incoming;
        } else {
          curNonStriker = incoming;
        }
      }
    }

    const runsForStrikeRotation =
      ball.extraType === 'wide' || ball.extraType === 'noball'
        ? Math.max(0, ball.totalRuns - 1)
        : ball.totalRuns;
    if (runsForStrikeRotation % 2 === 1) {
      [curStriker, curNonStriker] = [curNonStriker, curStriker];
    }

    const justFinishedOver = ball.isLegal && legalBalls % 6 === 0;
    if (justFinishedOver) {
      [curStriker, curNonStriker] = [curNonStriker, curStriker];
    }

    striker = curStriker;
    nonStriker = curNonStriker;
    lastBallOver = ball.over;
    lastBowler = ball.bowler;
  }

  const maxLegalBalls = oversLimit * 6;
  const targetReached = target !== null && runs >= target;
  const completed = wickets >= 10 || legalBalls >= maxLegalBalls || targetReached;

  // Determine current bowler for the active/upcoming ball
  const currentOverNumber = Math.floor(legalBalls / 6) + 1;
  let currentBowler = bowlingRoster.bowlers[(currentOverNumber - 1) % bowlingRoster.bowlers.length];
  if (lastBallOver === currentOverNumber && lastBowler) {
    currentBowler = lastBowler;
  } else if (lastBowler && currentBowler === lastBowler) {
    currentBowler = bowlingRoster.bowlers[currentOverNumber % bowlingRoster.bowlers.length];
  }

  const activeBatter = batterMap.get(striker);
  if (activeBatter && !activeBatter.out && !completed) {
    activeBatter.onStrike = true;
  }
  const activeBowl = bowlerMap.get(currentBowler);
  if (activeBowl && !completed) {
    activeBowl.currentBowler = true;
  }

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    completed,
    battingCard: Array.from(batterMap.values()),
    bowlingCard: Array.from(bowlerMap.values()),
    overTotals,
    striker,
    nonStriker,
    nextBatterIndex,
    currentBowler,
    lastBowler,
  };
}

export function buildMatchDetailView(
  match: MatchRecord,
  cycleBalls: BallRecord[],
  summaries: InningsSummaryRecord[] = []
): MatchDetailView {
  const ext = match.externalScore ?? null;
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1Short = match.innings1Team === match.teamB ? match.teamBShort : match.teamAShort;
  const inn2Short = match.innings2Team === match.teamA ? match.teamAShort : match.teamBShort;

  let innings1State = computeInningsState(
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

  if (ext?.innings1) {
    const e1 = ext.innings1;
    const completed1 =
      match.currentInnings === 2 ||
      match.status === 'completed' ||
      e1.wickets >= 10 ||
      e1.legalBalls >= match.oversLimit * 6;
    innings1State = {
      ...innings1State,
      battingTeam: e1.battingTeam || innings1State.battingTeam,
      runs: e1.runs,
      wickets: e1.wickets,
      legalBalls: e1.legalBalls,
      overs: e1.oversDisplay,
      runRate: e1.runRate,
      completed: completed1,
      battingCard: [],
      bowlingCard: [],
      overTotals: {},
    };
  }

  const target =
    innings1State.completed || match.currentInnings === 2 || Boolean(ext?.innings2)
      ? innings1State.runs + 1
      : null;

  let innings2State =
    match.currentInnings === 2 || inn2Balls.length > 0 || Boolean(ext?.innings2)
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
      : null;

  if (ext?.innings2 && innings2State) {
    const e2 = ext.innings2;
    const targetReached = target !== null && e2.runs >= target;
    const completed2 =
      match.status === 'completed' ||
      targetReached ||
      e2.wickets >= 10 ||
      e2.legalBalls >= match.oversLimit * 6;
    innings2State = {
      ...innings2State,
      battingTeam: e2.battingTeam || innings2State.battingTeam,
      runs: e2.runs,
      wickets: e2.wickets,
      legalBalls: e2.legalBalls,
      overs: e2.oversDisplay,
      runRate: e2.runRate,
      completed: completed2,
      battingCard: [],
      bowlingCard: [],
      overTotals: {},
    };
  }

  const activeState = match.currentInnings === 2 && innings2State ? innings2State : innings1State;

  const maxLegalBalls = match.oversLimit * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - activeState.legalBalls);
  const runsNeeded =
    match.currentInnings === 2 && target !== null ? Math.max(0, target - activeState.runs) : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : runsNeeded === 0
      ? 0
      : null;

  // Next predictable over: first over in current/active innings with 0 balls bowled yet!
  const currentInningsBalls = match.currentInnings === 2 ? inn2Balls : inn1Balls;
  const activeOverNum = Math.min(
    match.oversLimit,
    Math.floor(activeState.legalBalls / 6) + 1
  );
  const currentOverStarted = currentInningsBalls.some((b) => b.over === activeOverNum);

  let nextPredictableOver: number | null = null;
  if (match.status !== 'completed' && !activeState.completed) {
    if (!currentOverStarted) {
      nextPredictableOver = activeOverNum;
    } else if (activeOverNum < match.oversLimit) {
      nextPredictableOver = activeOverNum + 1;
    }
  }

  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    teamAShort: match.teamAShort,
    teamBShort: match.teamBShort,
    venue: match.venue,
    oversLimit: match.oversLimit,
    status: match.status,
    currentCycle: match.currentCycle,
    currentInnings: match.currentInnings,
    battingTeam: activeState.battingTeam,
    bowlingTeam: activeState.bowlingTeam,
    runs: activeState.runs,
    wickets: activeState.wickets,
    overs: activeState.overs,
    legalBalls: activeState.legalBalls,
    runRate: activeState.runRate,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    lastSeq: match.lastSeq,
    currentOver: activeOverNum,
    nextPredictableOver,
    autoSimulate: match.autoSimulate,
    loopForever: match.loopForever,
    winner: match.winner,
    resultText: match.resultText ?? ext?.statusText ?? null,
    striker: ext || activeState.completed ? null : activeState.striker,
    nonStriker: ext || activeState.completed ? null : activeState.nonStriker,
    bowler: ext || activeState.completed ? null : activeState.currentBowler,
    innings1: stripInternalInnings(innings1State),
    innings2: innings2State ? stripInternalInnings(innings2State) : null,
    activeInnings: stripInternalInnings(activeState),
    recentBalls: [...cycleBalls].slice(-40).reverse(),
    inningsSummaries: summaries,
  };
}

function stripInternalInnings(state: InningsState): InningsSummarySnapshot {
  return {
    innings: state.innings,
    battingTeam: state.battingTeam,
    bowlingTeam: state.bowlingTeam,
    runs: state.runs,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    overs: state.overs,
    runRate: state.runRate,
    extras: state.extras,
    fours: state.fours,
    sixes: state.sixes,
    completed: state.completed,
    battingCard: state.battingCard,
    bowlingCard: state.bowlingCard,
    overTotals: state.overTotals,
  };
}

export function toMatchSummary(detail: MatchDetailView): MatchSummaryView {
  return {
    id: detail.id,
    title: detail.title,
    teamA: detail.teamA,
    teamB: detail.teamB,
    teamAShort: detail.teamAShort,
    teamBShort: detail.teamBShort,
    venue: detail.venue,
    oversLimit: detail.oversLimit,
    status: detail.status,
    currentCycle: detail.currentCycle,
    currentInnings: detail.currentInnings,
    battingTeam: detail.battingTeam,
    bowlingTeam: detail.bowlingTeam,
    runs: detail.runs,
    wickets: detail.wickets,
    overs: detail.overs,
    legalBalls: detail.legalBalls,
    runRate: detail.runRate,
    target: detail.target,
    runsNeeded: detail.runsNeeded,
    ballsRemaining: detail.ballsRemaining,
    requiredRunRate: detail.requiredRunRate,
    lastSeq: detail.lastSeq,
    currentOver: detail.currentOver,
    nextPredictableOver: detail.nextPredictableOver,
    autoSimulate: detail.autoSimulate,
    loopForever: detail.loopForever,
    winner: detail.winner,
    resultText: detail.resultText,
    striker: detail.striker,
    nonStriker: detail.nonStriker,
    bowler: detail.bowler,
  };
}

export function buildMatchFactSheet(detail: MatchDetailView, cycleBalls: BallRecord[]): MatchFactSheet {
  const allBatters: Array<{ name: string; team: string; runs: number; balls: number; innings: 1 | 2 }> = [];
  for (const b of detail.innings1.battingCard) {
    allBatters.push({ name: b.name, team: detail.innings1.battingTeam, runs: b.runs, balls: b.balls, innings: 1 });
  }
  if (detail.innings2) {
    for (const b of detail.innings2.battingCard) {
      allBatters.push({ name: b.name, team: detail.innings2.battingTeam, runs: b.runs, balls: b.balls, innings: 2 });
    }
  }
  allBatters.sort((a, b) => b.runs - a.runs || a.balls - b.balls);

  const allBowlers: Array<{ name: string; team: string; wickets: number; runsConceded: number; innings: 1 | 2 }> = [];
  for (const bw of detail.innings1.bowlingCard) {
    allBowlers.push({
      name: bw.name,
      team: detail.innings1.bowlingTeam,
      wickets: bw.wickets,
      runsConceded: bw.runsConceded,
      innings: 1,
    });
  }
  if (detail.innings2) {
    for (const bw of detail.innings2.bowlingCard) {
      allBowlers.push({
        name: bw.name,
        team: detail.innings2.bowlingTeam,
        wickets: bw.wickets,
        runsConceded: bw.runsConceded,
        innings: 2,
      });
    }
  }
  allBowlers.sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

  let highestOver: { innings: 1 | 2; over: number; runs: number } | null = null;
  for (const [ovStr, r] of Object.entries(detail.innings1.overTotals)) {
    const ov = Number(ovStr);
    if (!highestOver || r > highestOver.runs) {
      highestOver = { innings: 1, over: ov, runs: r };
    }
  }
  if (detail.innings2) {
    for (const [ovStr, r] of Object.entries(detail.innings2.overTotals)) {
      const ov = Number(ovStr);
      if (!highestOver || r > highestOver.runs) {
        highestOver = { innings: 2, over: ov, runs: r };
      }
    }
  }

  return {
    matchId: detail.id,
    title: detail.title,
    venue: detail.venue,
    status: detail.status,
    oversLimit: detail.oversLimit,
    currentInnings: detail.currentInnings,
    battingTeam: detail.battingTeam,
    bowlingTeam: detail.bowlingTeam,
    target: detail.target,
    runsNeeded: detail.runsNeeded,
    ballsRemaining: detail.ballsRemaining,
    winner: detail.winner,
    resultText: detail.resultText,
    innings1: detail.innings1,
    innings2: detail.innings2,
    topScorer: allBatters[0] ?? null,
    topWicketTaker: allBowlers[0] ?? null,
    highestOver,
    lastBall: cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] : null,
    totalBallsRecorded: cycleBalls.length,
  };
}
