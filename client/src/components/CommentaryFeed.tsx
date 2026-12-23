import { Sparkles } from 'lucide-react';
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
        <p>No deliveries bowled in this cycle yet. Live balls will stream here automatically.</p>
      </div>
    );
  }

  return (
    <div className="commentary-list" role="feed" aria-label="Ball-by-ball commentary">
      {balls.map((ball) => {
        const badge = outcomeBadge(ball);
        const endOfOver = ball.isLegal && ball.legalBallsInnings % 6 === 0;
        return (
          <article
            key={`${ball.cycle}-${ball.seq}`}
            className={`ball-card ${ball.isWicket ? 'ball-wicket' : ''} ${
              ball.runsOffBat >= 4 ? 'ball-boundary' : ''
            }`}
          >
            <div className="ball-left">
              <span className="over-num tabular">{ball.overs}</span>
              <span className={`outcome-badge ${badge.cls} tabular`}>{badge.label}</span>
              <span className="seq-mini tabular">#{ball.seq}</span>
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
                  <Sparkles size={12} /> AI commentary syncing... ({ball.shot})
                </p>
              )}

              {endOfOver && (
                <div className="over-divider tabular">
                  End of Over {ball.over} · {ball.teamRuns}/{ball.teamWickets} (RR{' '}
                  {ball.runRate.toFixed(2)})
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
