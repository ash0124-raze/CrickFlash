import { useState } from 'react';
import { ApiError, api } from '../api';
import { BallRecord, MatchDetailView } from '../types';
import { SolarIcon } from './SolarIcon';

interface AdminScorerPadProps {
  match: MatchDetailView;
  token: string;
  isOffline: boolean;
  onMatchUpdated: (match: MatchDetailView, newBalls?: BallRecord[]) => void;
  onSyncedExternalMatches: () => Promise<void>;
  onOpenCreateMatch: () => void;
}

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'runout', 'stumped'] as const;

export function AdminScorerPad({
  match,
  token,
  isOffline,
  onMatchUpdated,
  onSyncedExternalMatches,
  onOpenCreateMatch,
}: AdminScorerPadProps) {
  const [busy, setBusy] = useState(false);
  const [wicketType, setWicketType] = useState<(typeof WICKET_TYPES)[number]>('caught');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function sendBall(body: Record<string, unknown>, label: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.simulate(match.id, body, token);
      if (res.match) onMatchUpdated(res.match, res.balls);
      setStatusMsg(`Recorded: ${label}`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Scorer action failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleCricketDataSync() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.syncLiveFeed(token);
      setStatusMsg(
        `CricketData.org synced ${res.synced} match(es) · Hits today: ${res.hitsToday}/${res.hitsLimit}`
      );
      await onSyncedExternalMatches();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'CricketData.org sync failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="scorer-console" aria-label="Admin Live Scorer Console">
      <div className="scorer-head">
        <div className="title-with-icon">
          <SolarIcon name="shield-linear" size={15} />
          <strong>Official Scorer Console</strong>
          <span className="muted-xs">({match.teamAShort} vs {match.teamBShort})</span>
        </div>

        <div className="scorer-meta-actions">
          <button
            type="button"
            className="btn-primary btn-xs"
            disabled={busy || isOffline}
            onClick={onOpenCreateMatch}
          >
            + New Match
          </button>
          <button
            type="button"
            className="btn-secondary btn-xs"
            disabled={busy || isOffline}
            onClick={() => void sendBall({ action: 'over' }, 'Finish Over')}
          >
            +Finish Over
          </button>
          <button
            type="button"
            className="btn-secondary btn-xs"
            disabled={busy || isOffline}
            onClick={() =>
              void sendBall(
                { action: match.autoSimulate ? 'pause' : 'resume' },
                match.autoSimulate ? 'Auto Paused' : 'Auto Resumed'
              )
            }
          >
            {match.autoSimulate ? (
              <SolarIcon name="pause-linear" size={12} />
            ) : (
              <SolarIcon name="play-linear" size={12} />
            )}
            {match.autoSimulate ? 'Pause Auto' : 'Resume Auto'}
          </button>
          <button
            type="button"
            className="btn-secondary btn-xs"
            disabled={busy || isOffline}
            onClick={() => void sendBall({ action: 'reset' }, 'New Match Cycle')}
          >
            <SolarIcon name="restart-linear" size={12} /> New Cycle
          </button>
          <button
            type="button"
            className="btn-secondary btn-xs"
            disabled={busy || isOffline}
            onClick={() => void handleCricketDataSync()}
            title="Fetch live matches from CricketData.org (uses 1 of 100 daily free hits)"
          >
            <SolarIcon name="bolt-linear" size={12} /> Sync CricketData.org
          </button>
        </div>
      </div>

      <div className="scorer-pad-grid">
        <div className="pad-group">
          <span className="pad-label">Runs</span>
          <div className="pad-row">
            {[0, 1, 2, 3].map((r) => (
              <button
                key={r}
                type="button"
                className="pad-btn tabular"
                disabled={busy || isOffline}
                onClick={() => void sendBall({ runsOffBat: r }, `${r} run${r === 1 ? '' : 's'}`)}
              >
                {r}
              </button>
            ))}
            <button
              type="button"
              className="pad-btn pad-four tabular"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ runsOffBat: 4 }, 'Four (4)')}
            >
              4
            </button>
            <button
              type="button"
              className="pad-btn pad-six tabular"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ runsOffBat: 6 }, 'Six (6)')}
            >
              6
            </button>
          </div>
        </div>

        <div className="pad-group">
          <span className="pad-label">Extras</span>
          <div className="pad-row">
            <button
              type="button"
              className="pad-btn pad-extra"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ extraType: 'wide', extras: 1 }, 'Wide (+1)')}
            >
              Wd
            </button>
            <button
              type="button"
              className="pad-btn pad-extra"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ extraType: 'noball', extras: 1 }, 'No-Ball (+1)')}
            >
              Nb
            </button>
            <button
              type="button"
              className="pad-btn pad-extra"
              disabled={busy || isOffline}
              onClick={() =>
                void sendBall({ extraType: 'noball', extras: 1, runsOffBat: 4 }, 'No-Ball + 4')
              }
            >
              Nb+4
            </button>
            <button
              type="button"
              className="pad-btn pad-extra"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ extraType: 'bye', extras: 1 }, 'Bye (+1)')}
            >
              Bye
            </button>
            <button
              type="button"
              className="pad-btn pad-extra"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ extraType: 'legbye', extras: 1 }, 'Leg-Bye (+1)')}
            >
              Lb
            </button>
          </div>
        </div>

        <div className="pad-group">
          <span className="pad-label">Wicket</span>
          <div className="pad-row">
            <select
              aria-label="Wicket dismissal type"
              className="wicket-select"
              value={wicketType}
              onChange={(e) => setWicketType(e.target.value as (typeof WICKET_TYPES)[number])}
            >
              {WICKET_TYPES.map((wt) => (
                <option key={wt} value={wt}>
                  {wt.charAt(0).toUpperCase() + wt.slice(1)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="pad-btn pad-wicket"
              disabled={busy || isOffline}
              onClick={() =>
                void sendBall({ isWicket: true, wicketType }, `Wicket (${wicketType})`)
              }
            >
              Out
            </button>
            <button
              type="button"
              className="pad-btn"
              disabled={busy || isOffline}
              onClick={() => void sendBall({ count: 1 }, 'Random Delivery')}
              title="Simulate random realistic delivery"
            >
              <SolarIcon name="restart-linear" size={13} /> Auto 1
            </button>
          </div>
        </div>
      </div>

      {(statusMsg || errorMsg) && (
        <div className={`scorer-feedback ${errorMsg ? 'err' : 'ok'}`} role="status">
          {errorMsg || statusMsg}
        </div>
      )}
    </section>
  );
}
