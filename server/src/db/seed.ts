import { AppConfig } from '../config.js';
import { MatchStore } from '../db/store.js';
import { hashPassword } from '../services/authService.js';
import { NewBallInput } from '../types.js';

const DEMO_OPENING_BALLS: NewBallInput[] = [
  {
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'R. Sharma',
    nonStriker: 'S. Gill',
    bowler: 'M. Starc',
    shot: 'tucked off the hip to fine leg',
  },
  {
    runsOffBat: 4,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'S. Gill',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'crisp cover drive',
  },
  {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'S. Gill',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'solid forward defense',
  },
  {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: true,
    wicketType: 'caught',
    dismissedBatter: 'S. Gill',
    batter: 'S. Gill',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'thick outside edge to slip',
  },
  {
    runsOffBat: 2,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'wristy flick through mid-wicket',
  },
  {
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    shot: 'punched down to long-on',
  },
  {
    runsOffBat: 6,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'J. Hazlewood',
    shot: 'lofted straight drive over long-off',
  },
  {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'J. Hazlewood',
    shot: 'cleanly left outside off',
  },
];

export function formatDeterministicCommentarySeed(ball: {
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  shot: string;
  overs: string;
}): string {
  if (ball.isWicket) {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: WICKET (${ball.wicketType || 'out'})! ${ball.shot} ends the stay.`;
  }
  if (ball.extraType === 'wide') {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: Wide ball down the tramline, ${ball.extras} extra added.`;
  }
  if (ball.extraType === 'noball') {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: No ball! ${ball.runsOffBat + ball.extras} runs added to the total.`;
  }
  if (ball.runsOffBat === 6) {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: MAXIMUM! Six runs with a ${ball.shot}.`;
  }
  if (ball.runsOffBat === 4) {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: FOUR! ${ball.batter} threads a ${ball.shot} to the fence.`;
  }
  if (ball.runsOffBat === 0) {
    return `${ball.overs} ${ball.bowler} to ${ball.batter}: Dot ball, ${ball.shot}.`;
  }
  return `${ball.overs} ${ball.bowler} to ${ball.batter}: ${ball.runsOffBat} run${ball.runsOffBat > 1 ? 's' : ''}, ${ball.shot}.`;
}

export async function seedDatabase(store: MatchStore, config: AppConfig): Promise<void> {
  if (config.isProd) {
    // Clean up any leftover local dev test accounts in production DBs (e.g. shared Neon dev->prod DB)
    if (config.fanEmail !== 'fan@krikbuzz.live') {
      const removedFan = await store.deleteUserByEmail('fan@krikbuzz.live');
      if (removedFan) {
        console.info('[Seed] Removed leftover dev fan account from production database.');
      }
    }
    if (config.adminEmail !== 'admin@krikbuzz.live' || config.adminPassword === 'Admin123!') {
      const removedAdmin = await store.deleteUserByEmail('admin@krikbuzz.live');
      if (removedAdmin) {
        console.info('[Seed] Removed leftover default dev admin account from production database.');
      }
    }
  }

  // Seed admin user when configured (reject insecure default dev password in production)
  if (config.adminEmail && config.adminPassword) {
    if (config.isProd && config.adminPassword === 'Admin123!') {
      console.warn(
        '[Seed] Refusing to seed default dev admin password Admin123! in production; set a strong ADMIN_PASSWORD.'
      );
    } else {
      const existingAdmin = await store.findUserByEmail(config.adminEmail);
      if (!existingAdmin) {
        await store.createUser({
          email: config.adminEmail,
          name: 'Match Referee (Admin)',
          passwordHash: hashPassword(config.adminPassword),
          role: 'admin',
        });
      }
    }
  }

  // Never seed default demo fan account in production
  if (!config.isProd && config.fanEmail && config.fanPassword) {
    const existingFan = await store.findUserByEmail(config.fanEmail);
    if (!existingFan) {
      await store.createUser({
        email: config.fanEmail,
        name: 'Cricket Fan',
        passwordHash: hashPassword(config.fanPassword),
        role: 'fan',
      });
    }
  }

  const demoCreated = await store.ensureMatchExists({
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
    lastSeq: 0,
    battingTeam: 'India Blues',
    bowlingTeam: 'Australia Golds',
    innings1Team: 'India Blues',
    innings2Team: 'Australia Golds',
    autoSimulate: true,
    loopForever: true,
    winner: null,
    resultText: null,
  });

  if (demoCreated) {
    for (const ballInput of DEMO_OPENING_BALLS) {
      const res = await store.appendBallAtomic('demo', () => ballInput);
      await store.updateBallCommentary('demo', res.ball.seq, formatDeterministicCommentarySeed(res.ball));
    }
  }

  // Second match for manual / admin-controlled stepping & deterministic contract testing
  await store.ensureMatchExists({
    id: 'ipl-classic',
    title: 'Mumbai Titans vs Chennai Kings',
    teamA: 'Mumbai Titans',
    teamB: 'Chennai Kings',
    teamAShort: 'MUM',
    teamBShort: 'CHE',
    venue: 'MA Chidambaram Stadium, Chennai',
    oversLimit: 20,
    status: 'live',
    currentCycle: 1,
    currentInnings: 1,
    lastSeq: 0,
    battingTeam: 'Mumbai Titans',
    bowlingTeam: 'Chennai Kings',
    innings1Team: 'Mumbai Titans',
    innings2Team: 'Chennai Kings',
    autoSimulate: false,
    loopForever: false,
    winner: null,
    resultText: null,
  });
}
