import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { BallRecord, MatchDetailView } from '../types';
import { SolarIcon } from './SolarIcon';

interface ScoreboardHeroProps {
  match: MatchDetailView;
  balls: BallRecord[];
  wicketFlash: BallRecord | null;
}

type EventFlashKind = 'six' | 'four' | 'wicket' | null;

function ballChipLabel(ball: BallRecord): { text: string; tone: string } {
  if (ball.isWicket) return { text: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { text: `${ball.totalRuns}wd`, tone: 'extra' };
  if (ball.extraType === 'noball') return { text: `${ball.totalRuns}nb`, tone: 'extra' };
  if (ball.runsOffBat === 6) return { text: '6', tone: 'six' };
  if (ball.runsOffBat === 4) return { text: '4', tone: 'four' };
  return { text: String(ball.totalRuns), tone: ball.totalRuns === 0 ? 'dot' : 'run' };
}

export function ScoreboardHero({ match, balls, wicketFlash }: ScoreboardHeroProps) {
  const boardRef = useRef<HTMLElement | null>(null);
  const scoreNumRef = useRef<HTMLSpanElement | null>(null);
  const prevMatchKeyRef = useRef<string>('');
  const prevScoreKeyRef = useRef<string>('');
  const prevSeqRef = useRef<number>(match.lastSeq);
  const [flashKind, setFlashKind] = useState<EventFlashKind>(null);

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from(el, {
        y: 14,
        opacity: 0,
        duration: 0.5,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    });
    return () => mm.revert();
  }, []);

  useEffect(() => {
    const matchKey = `${match.id}:${match.currentCycle}`;
    const scoreKey = `${match.runs}/${match.wickets}`;
    const sameMatch = prevMatchKeyRef.current === matchKey;

    if (sameMatch && prevScoreKeyRef.current !== scoreKey && scoreNumRef.current) {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.fromTo(
          scoreNumRef.current,
          { scale: 1.07, y: -2 },
          { scale: 1, y: 0, duration: 0.42, ease: 'back.out(2)', clearProps: 'transform' }
        );
      });
      mm.revert();
    }

    let flashTimer: number | null = null;
    if (sameMatch && match.lastSeq > prevSeqRef.current && balls[0]) {
      const latest = balls[0];
      const nextFlash: EventFlashKind = latest.isWicket
        ? 'wicket'
        : latest.runsOffBat === 6
        ? 'six'
        : latest.runsOffBat === 4
        ? 'four'
        : null;
      if (nextFlash) {
        setFlashKind(nextFlash);
        flashTimer = window.setTimeout(() => setFlashKind(null), 1200);
      }
    }

    prevMatchKeyRef.current = matchKey;
    prevScoreKeyRef.current = scoreKey;
    prevSeqRef.current = match.lastSeq;
    return () => {
      if (flashTimer !== null) window.clearTimeout(flashTimer);
    };
  }, [match.id, match.currentCycle, match.runs, match.wickets, match.lastSeq, balls]);
  const recentStrip = balls.slice(0, 8).reverse();
  const strikerStat = match.activeInnings.battingCard.find((b) => b.name === match.striker);
  const nonStrikerStat = match.activeInnings.battingCard.find((b) => b.name === match.nonStriker);
  const bowlerStat = match.activeInnings.bowlingCard.find((bw) => bw.name === match.bowler);

  const inn1Short =
    match.innings1.battingTeam === match.teamB ? match.teamBShort : match.teamAShort;
  const inn1Text = `${inn1Short} ${match.innings1.runs}/${match.innings1.wickets} (${match.innings1.overs})`;
  const isExternalFeed = match.id.startsWith('cd-');
  const latestSummary =
    match.inningsSummaries.length > 0
      ? match.inningsSummaries[match.inningsSummaries.length - 1]
      : null;

  const overEntries = Object.entries(match.activeInnings.overTotals)
    .map(([ov, runs]) => ({ over: Number(ov), runs }))
    .sort((a, b) => a.over - b.over);
  const maxOverRuns = Math.max(12, ...overEntries.map((o) => o.runs));
  const chasePct =
    match.target && match.target > 0
      ? Math.min(100, Math.round((match.runs / match.target) * 100))
      : null;

  const statusLabel =
    match.status === 'completed'
      ? 'Match complete'
      : match.status === 'paused'
      ? 'Match paused'
      : `Live, Innings ${match.currentInnings}`;

  return (
    <section
      ref={boardRef}
      className={`hero-board ${flashKind ? `flash-${flashKind}` : ''}`}
      aria-label="Live scoreboard"
    >
      {wicketFlash && (
        <div className="wicket-banner" role="status" aria-live="assertive">
          <SolarIcon name="fire-linear" size={16} />
          <span>
            <strong>Wicket!</strong> {wicketFlash.dismissedBatter || wicketFlash.batter} out (
            {wicketFlash.wicketType}), {wicketFlash.bowler} strikes at {wicketFlash.overs} overs
          </span>
        </div>
      )}

      <div className="hero-meta-bar">
        <div className="match-meta">
          <span className="status-tag">
            {match.status === 'live' && <span className="pulse-dot" />}
            {statusLabel}
          </span>
          <span className="venue-text">{match.venue}</span>
          {flashKind && (
            <span className={`flash-callout ${flashKind}`} aria-live="polite">
              {flashKind === 'six' ? 'SIX!' : flashKind === 'four' ? 'FOUR!' : 'WICKET!'}
            </span>
          )}
        </div>
        <span className="seq-tag tabular">
          {match.loopForever ? `Loop ${match.currentCycle}, ` : ''}Ball #{match.lastSeq}
        </span>
      </div>

      <div className="hero-main-grid">
        <div className="score-stage" aria-live="polite">
          <div className="matchup-title">
            <span className="batting-team">{match.battingTeam}</span>
            <span className="bowling-vs">vs {match.bowlingTeam}</span>
          </div>

          <div className="score-figures tabular">
            <span ref={scoreNumRef} className="giant-score">
              {match.runs}/{match.wickets}
            </span>
            <span className="overs-figure">
              {match.overs} / {match.oversLimit} ov
            </span>
          </div>

          <div className="rate-line tabular">
            <span>
              Run rate <strong>{match.runRate.toFixed(2)}</strong>
            </span>
            {match.target !== null && (
              <span>
                Target <strong>{match.target}</strong>
              </span>
            )}
            {match.runsNeeded !== null && (
              <span className="chase-need">
                Need {match.runsNeeded} off {match.ballsRemaining} balls (RRR{' '}
                {(match.requiredRunRate ?? 0).toFixed(2)})
              </span>
            )}
            {match.currentInnings === 2 && <span className="inn1-ref">{inn1Text}</span>}
          </div>

          {match.resultText && (
            <div className="result-banner">
              <SolarIcon name="cup-star-linear" size={15} /> {match.resultText}
            </div>
          )}

          {chasePct !== null && !match.resultText && (
            <div className="chase-meter" aria-label="Chase progress">
              <div className="chase-meter-bar" style={{ width: `${chasePct}%` }} />
            </div>
          )}
        </div>

        <div className="crease-ledger">
          <div className="ledger-col">
            <span className="ledger-heading">At the crease</span>
            {strikerStat ? (
              <div className="ledger-row tabular">
                <span className="ledger-name">
                  {strikerStat.name}
                  <span className="strike-star">*</span>
                </span>
                <span className="ledger-val">
                  {strikerStat.runs} ({strikerStat.balls})
                </span>
              </div>
            ) : (
              <div className="muted-xs">
                {isExternalFeed && match.status === 'live'
                  ? 'Live team score feed'
                  : 'Innings break'}
              </div>
            )}
            {nonStrikerStat && (
              <div className="ledger-row tabular secondary">
                <span className="ledger-name">{nonStrikerStat.name}</span>
                <span className="ledger-val">
                  {nonStrikerStat.runs} ({nonStrikerStat.balls})
                </span>
              </div>
            )}
          </div>

          <div className="ledger-col">
            <span className="ledger-heading">Bowling</span>
            {bowlerStat ? (
              <div className="ledger-row tabular">
                <span className="ledger-name">{bowlerStat.name}</span>
                <span className="ledger-val">
                  {bowlerStat.wickets}-{bowlerStat.runsConceded} ({bowlerStat.overs})
                </span>
              </div>
            ) : (
              <div className="muted-xs">
                {isExternalFeed && match.status === 'live'
                  ? 'Synced via CricketData.org'
                  : 'Waiting for bowler'}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="hero-telemetry-bar">
        <div className="recent-strip" aria-label="Recent deliveries">
          <span className="strip-heading">Recent balls</span>
          <div className="strip-pills">
            {recentStrip.length === 0 ? (
              <span className="muted-xs">Waiting for opening delivery</span>
            ) : (
              recentStrip.map((b, idx) => {
                const chip = ballChipLabel(b);
                const isLatest = idx === recentStrip.length - 1;
                return (
                  <span
                    key={b.seq}
                    className={`ball-pill ${chip.tone} ${isLatest ? 'ball-pill-latest' : ''} tabular`}
                    title={`Over ${b.overs}: ${b.bowler} to ${b.batter}`}
                  >
                    {chip.text}
                  </span>
                );
              })
            )}
          </div>
        </div>

        {overEntries.length > 0 && (
          <div className="momentum-strip" aria-label="Runs scored per over">
            <span className="strip-heading">Runs by over</span>
            <div className="momentum-bars">
              {overEntries.map((o) => {
                const bucketCls = o.runs >= 11 ? 'high' : o.runs >= 6 ? 'mid' : 'low';
                const heightPct = Math.max(18, Math.round((o.runs / maxOverRuns) * 100));
                return (
                  <div
                    key={o.over}
                    className="momentum-col"
                    title={`Over ${o.over}: ${o.runs} runs`}
                  >
                    <span className="momentum-val tabular">{o.runs}</span>
                    <div className="momentum-track">
                      <div
                        className={`momentum-fill ${bucketCls}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="momentum-ov tabular">{o.over}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {latestSummary && (
        <div className="summary-spotlight" aria-label="Innings summary">
          <div className="summary-head">
            <SolarIcon name="stars-linear" size={14} />
            <strong>Innings {latestSummary.innings} summary</strong>
          </div>
          <p className="summary-text">{latestSummary.summaryText}</p>
          <ul className="highlights-list">
            {latestSummary.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
