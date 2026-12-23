import { Flame, Sparkles, Trophy } from 'lucide-react';
import { BallRecord, MatchDetailView } from '../types';

interface ScoreboardHeroProps {
  match: MatchDetailView;
  balls: BallRecord[];
  wicketFlash: BallRecord | null;
}

function ballChipLabel(ball: BallRecord): { text: string; tone: string } {
  if (ball.isWicket) return { text: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { text: `${ball.totalRuns}wd`, tone: 'extra' };
  if (ball.extraType === 'noball') return { text: `${ball.totalRuns}nb`, tone: 'extra' };
  if (ball.runsOffBat === 6) return { text: '6', tone: 'six' };
  if (ball.runsOffBat === 4) return { text: '4', tone: 'four' };
  return { text: String(ball.totalRuns), tone: ball.totalRuns === 0 ? 'dot' : 'run' };
}

export function ScoreboardHero({ match, balls, wicketFlash }: ScoreboardHeroProps) {
  const recentStrip = balls.slice(0, 8).reverse();
  const strikerStat = match.activeInnings.battingCard.find((b) => b.name === match.striker);
  const nonStrikerStat = match.activeInnings.battingCard.find((b) => b.name === match.nonStriker);
  const bowlerStat = match.activeInnings.bowlingCard.find((bw) => bw.name === match.bowler);

  const inn1Text = `${match.teamAShort} ${match.innings1.runs}/${match.innings1.wickets} (${match.innings1.overs})`;
  const latestSummary =
    match.inningsSummaries.length > 0
      ? match.inningsSummaries[match.inningsSummaries.length - 1]
      : null;

  return (
    <section className="hero-card" aria-label="Live Scoreboard">
      {wicketFlash && (
        <div className="wicket-banner" role="status" aria-live="assertive">
          <Flame size={16} />
          <span>
            <strong>WICKET!</strong> {wicketFlash.dismissedBatter || wicketFlash.batter} out (
            {wicketFlash.wicketType}) · {wicketFlash.bowler} strikes at {wicketFlash.overs} ov
          </span>
        </div>
      )}

      <div className="hero-top-row">
        <div className="match-meta">
          <span className="pill live-pill">
            <span className="pulse-dot" />
            {match.status === 'completed'
              ? 'FINAL'
              : match.status === 'paused'
              ? 'PAUSED'
              : `LIVE · INN ${match.currentInnings}`}
          </span>
          <span className="venue-text">{match.venue}</span>
        </div>
        <span className="cycle-tag tabular">
          {match.loopForever ? `Cycle #${match.currentCycle} · ` : ''}
          Seq #{match.lastSeq}
        </span>
      </div>

      <div className="hero-score-grid">
        <div className="score-main" aria-live="polite">
          <div className="team-row">
            <span className="team-badge">{match.battingTeam}</span>
            <span className="vs-label">vs {match.bowlingTeam}</span>
          </div>
          <div className="score-digits tabular">
            <span className="big-score">
              {match.runs}/{match.wickets}
            </span>
            <span className="overs-text">
              ({match.overs} / {match.oversLimit} ov)
            </span>
          </div>
          <div className="rate-row tabular">
            <span>
              CRR: <strong>{match.runRate.toFixed(2)}</strong>
            </span>
            {match.target !== null && (
              <>
                <span>
                  Target: <strong>{match.target}</strong>
                </span>
                {match.runsNeeded !== null && (
                  <span className="chase-badge">
                    Need {match.runsNeeded} off {match.ballsRemaining}b (RRR{' '}
                    {(match.requiredRunRate ?? 0).toFixed(2)})
                  </span>
                )}
              </>
            )}
            {match.currentInnings === 2 && (
              <span className="inn1-chip">{inn1Text}</span>
            )}
          </div>
          {match.resultText && (
            <div className="result-banner">
              <Trophy size={15} /> {match.resultText}
            </div>
          )}
        </div>

        <div className="crease-panel">
          <div className="crease-box">
            <div className="crease-label">AT THE CREASE</div>
            {strikerStat ? (
              <div className="crease-player tabular">
                <span className="player-name">
                  {strikerStat.name} <span className="strike-star">*</span>
                </span>
                <span className="player-fig">
                  {strikerStat.runs} ({strikerStat.balls})
                </span>
              </div>
            ) : (
              <div className="muted-xs">Innings break</div>
            )}
            {nonStrikerStat && (
              <div className="crease-player tabular muted-player">
                <span className="player-name">{nonStrikerStat.name}</span>
                <span className="player-fig">
                  {nonStrikerStat.runs} ({nonStrikerStat.balls})
                </span>
              </div>
            )}
          </div>

          <div className="crease-box">
            <div className="crease-label">BOWLING</div>
            {bowlerStat ? (
              <div className="crease-player tabular">
                <span className="player-name">{bowlerStat.name}</span>
                <span className="player-fig">
                  {bowlerStat.wickets}-{bowlerStat.runsConceded} ({bowlerStat.overs})
                </span>
              </div>
            ) : (
              <div className="muted-xs">—</div>
            )}
          </div>
        </div>
      </div>

      <div className="recent-strip" aria-label="Recent deliveries">
        <span className="strip-label">RECENT</span>
        <div className="strip-pills">
          {recentStrip.length === 0 ? (
            <span className="muted-xs">Waiting for first ball...</span>
          ) : (
            recentStrip.map((b) => {
              const chip = ballChipLabel(b);
              return (
                <span
                  key={b.seq}
                  className={`ball-pill ${chip.tone} tabular`}
                  title={`Over ${b.overs}: ${b.bowler} to ${b.batter}`}
                >
                  {chip.text}
                </span>
              );
            })
          )}
        </div>
      </div>

      {latestSummary && (
        <div className="summary-spotlight" aria-label="AI Innings Summary">
          <div className="summary-head">
            <Sparkles size={15} />
            <strong>Innings {latestSummary.innings} AI Summary</strong>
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
