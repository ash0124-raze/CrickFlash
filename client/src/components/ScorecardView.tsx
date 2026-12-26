import { useEffect, useRef, useState } from 'react';
import { InningsSummarySnapshot, MatchDetailView } from '../types';

interface ScorecardViewProps {
  match: MatchDetailView;
}

function InningsTable({ inn, isExternalFeed }: { inn: InningsSummarySnapshot; isExternalFeed: boolean }) {
  return (
    <div className="scorecard-block">
      <div className="scorecard-header">
        <div>
          <h3>
            Innings {inn.innings}: {inn.battingTeam}
          </h3>
          <span className="muted-xs">
            Extras: {inn.extras} · 4s: {inn.fours} · 6s: {inn.sixes}
          </span>
        </div>
        <div className="scorecard-total tabular">
          {inn.runs}/{inn.wickets} <span>({inn.overs} ov, RR {inn.runRate.toFixed(2)})</span>
        </div>
      </div>

      <div className="table-scroll">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Batter</th>
              <th className="num">R</th>
              <th className="num">B</th>
              <th className="num">4s</th>
              <th className="num">6s</th>
              <th className="num">SR</th>
            </tr>
          </thead>
          <tbody>
            {inn.battingCard.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted-xs">
                  {isExternalFeed
                    ? `Live innings total (${inn.runs}/${inn.wickets} in ${inn.overs} ov) synced from CricketData.org. Individual batter cards appear when ball-by-ball scorer input is recorded.`
                    : 'No batters have faced a delivery yet.'}
                </td>
              </tr>
            ) : (
              inn.battingCard.map((b) => (
                <tr key={b.name} className={b.onStrike ? 'highlight-row' : ''}>
                  <td>
                    <div className="batter-cell">
                      <span>
                        {b.name}
                        {b.onStrike ? '*' : ''}
                      </span>
                      <small className="dismissal-text">
                        {b.out ? b.dismissal : 'not out'}
                      </small>
                    </div>
                  </td>
                  <td className="num strong tabular">{b.runs}</td>
                  <td className="num tabular">{b.balls}</td>
                  <td className="num tabular">{b.fours}</td>
                  <td className="num tabular">{b.sixes}</td>
                  <td className="num tabular">{b.strikeRate.toFixed(1)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="table-scroll mt-sm">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Bowler</th>
              <th className="num">O</th>
              <th className="num">M</th>
              <th className="num">R</th>
              <th className="num">W</th>
              <th className="num">ECON</th>
            </tr>
          </thead>
          <tbody>
            {inn.bowlingCard.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted-xs">
                  No overs bowled yet.
                </td>
              </tr>
            ) : (
              inn.bowlingCard.map((bw) => (
                <tr key={bw.name} className={bw.currentBowler ? 'highlight-row' : ''}>
                  <td>
                    {bw.name}
                    {bw.currentBowler ? ' *' : ''}
                  </td>
                  <td className="num tabular">{bw.overs}</td>
                  <td className="num tabular">{bw.maidens}</td>
                  <td className="num tabular">{bw.runsConceded}</td>
                  <td className="num strong tabular">{bw.wickets}</td>
                  <td className="num tabular">{bw.economy.toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ScorecardView({ match }: ScorecardViewProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(match.currentInnings);
  const prevMatchKeyRef = useRef<string>(`${match.id}:${match.currentCycle}`);
  const prevInningsRef = useRef<1 | 2>(match.currentInnings);

  useEffect(() => {
    const key = `${match.id}:${match.currentCycle}`;
    if (prevMatchKeyRef.current !== key) {
      prevMatchKeyRef.current = key;
      prevInningsRef.current = match.currentInnings;
      setSelectedInnings(match.currentInnings);
      return;
    }
    if (match.currentInnings !== prevInningsRef.current) {
      prevInningsRef.current = match.currentInnings;
      setSelectedInnings(match.currentInnings);
      return;
    }
    if (selectedInnings === 2 && !match.innings2) {
      setSelectedInnings(1);
    }
  }, [match.id, match.currentCycle, match.currentInnings, match.innings2, selectedInnings]);

  const activeInn =
    selectedInnings === 2 && match.innings2 ? match.innings2 : match.innings1;
  const inn1Short =
    match.innings1.battingTeam === match.teamB ? match.teamBShort : match.teamAShort;
  const inn2Short =
    match.innings2?.battingTeam === match.teamA
      ? match.teamAShort
      : match.teamBShort;
  const isExternalFeed = match.id.startsWith('cd-');

  return (
    <div className="panel-body">
      <div className="segmented-tabs" role="tablist" aria-label="Innings selector">
        <button
          type="button"
          role="tab"
          aria-selected={selectedInnings === 1}
          className={selectedInnings === 1 ? 'active' : ''}
          onClick={() => setSelectedInnings(1)}
        >
          1st Inns, {inn1Short} ({match.innings1.runs}/{match.innings1.wickets})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={selectedInnings === 2}
          disabled={!match.innings2}
          className={selectedInnings === 2 ? 'active' : ''}
          onClick={() => setSelectedInnings(2)}
        >
          2nd Inns, {inn2Short}{' '}
          {match.innings2 ? `(${match.innings2.runs}/${match.innings2.wickets})` : '(Yet to bat)'}
        </button>
      </div>

      <InningsTable inn={activeInn} isExternalFeed={isExternalFeed} />
    </div>
  );
}
