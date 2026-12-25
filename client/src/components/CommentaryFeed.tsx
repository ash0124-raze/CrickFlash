import { useEffect, useRef } from 'react';
import { BallRecord } from '../types';

interface CommentaryFeedProps {
  balls: BallRecord[];
  loading: boolean;
}

function outcomeBadge(ball: BallRecord): { label: string; cls: string } {
  if (ball.isWicket) return { label: 'W', cls: 'wicket' };
  if (ball.extraType === 'wide') return { label: `${ball.totalRuns}wd`, cls: 'extra' };
  if (ball.extraType === 'noball') return { label: `${ball.totalRuns}nb`, cls: 'extra' };
  if (ball.runsOffBat === 6) return { label: '6', cls: 'six' };
  if (ball.runsOffBat === 4) return { label: '4', cls: 'four' };
  return { label: String(ball.totalRuns), cls: ball.totalRuns === 0 ? 'dot' : 'run' };
}

export function CommentaryFeed({ balls, loading }: CommentaryFeedProps) {
  const seenKeysRef = useRef<Set<string>>(new Set());
  const activeMatchIdRef = useRef<string | null>(null);
  const animatedOnceRef = useRef<Set<string>>(new Set());

  const currentMatchId = balls[0]?.matchId ?? null;
  if (currentMatchId !== activeMatchIdRef.current) {
    activeMatchIdRef.current = currentMatchId;
    seenKeysRef.current = new Set(balls.map((b) => `${b.matchId}:${b.cycle}:${b.seq}`));
    animatedOnceRef.current = new Set();
  }

  useEffect(() => {
    for (const b of balls) {
      seenKeysRef.current.add(`${b.matchId}:${b.cycle}:${b.seq}`);
    }
  }, [balls]);
  if (loading) {
    return (
      <div className="panel-body">
        <div className="skeleton-line" />
        <div className="skeleton-line short" />
        <div className="skeleton-line" />
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="empty-state">
        <p>No deliveries bowled yet. Live commentary appears here as soon as play starts.</p>
      </div>
    );
  }

  return (
    <div className="commentary-list" role="feed" aria-label="Ball-by-ball commentary">
      {balls.map((ball) => {
        const badge = outcomeBadge(ball);
        const endOfOver = ball.isLegal && ball.legalBallsInnings % 6 === 0;
        const ballKey = `${ball.matchId}:${ball.cycle}:${ball.seq}`;
        const isLiveNew = !seenKeysRef.current.has(ballKey);
        if (isLiveNew) animatedOnceRef.current.add(ballKey);
        const showEnter = isLiveNew || animatedOnceRef.current.has(ballKey);
        return (
          <article
            key={`${ball.cycle}-${ball.seq}`}
            className={`ball-row ${showEnter ? 'ball-row-enter' : ''} ${
              ball.isWicket ? 'ball-wicket' : ''
            } ${ball.runsOffBat >= 4 ? 'ball-boundary' : ''}`}
          >
            <div className="ball-left">
              <span className="over-num tabular">{ball.overs}</span>
              <span className={`outcome-badge ${badge.cls} tabular`}>{badge.label}</span>
            </div>

            <div className="ball-content">
              <div className="ball-headline">
                <strong>
                  {ball.bowler} to {ball.batter}
                </strong>
                <span className="score-tag tabular">
                  {ball.teamRuns}/{ball.teamWickets}
                </span>
              </div>

              {ball.commentary ? (
                <p className="ball-comm">{ball.commentary}</p>
              ) : (
                <p className="ball-comm pending-comm">
                  {ball.shot} — writing commentary...
                </p>
              )}

              {endOfOver && (
                <div className="over-divider tabular">
                  <span>End of over {ball.over}</span>
                  <span>
                    {ball.teamRuns}/{ball.teamWickets}, RR {ball.runRate.toFixed(2)}
                  </span>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
