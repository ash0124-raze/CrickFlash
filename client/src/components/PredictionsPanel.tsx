import { useState } from 'react';
import { ApiError, api } from '../api';
import { SolarIcon } from './SolarIcon';
import {
  LeaderboardEntry,
  MatchDetailView,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from '../types';

interface PredictionsPanelProps {
  match: MatchDetailView;
  user: PublicUser | null;
  token: string | null;
  predictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  isOffline: boolean;
  onRequireAuth: () => void;
  onPredictionCreated: (pred: PredictionRecord) => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

export function PredictionsPanel({
  match,
  user,
  token,
  predictions,
  leaderboard,
  isOffline,
  onRequireAuth,
  onPredictionCreated,
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const targetOver = match.nextPredictableOver;
  const existingForTarget = targetOver
    ? predictions.find((p) => p.innings === match.currentInnings && p.over === targetOver)
    : undefined;

  async function handlePredict(bucket: PredictionBucket) {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    if (!targetOver) return;
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await api.submitPrediction(
        match.id,
        { innings: match.currentInnings, over: targetOver, bucket },
        token
      );
      onPredictionCreated(res.prediction);
      setSuccess(`Saved ${bucket} runs for Over ${targetOver}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save prediction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-body stack-md">
      <div className="predict-block">
        <div className="predict-head">
          <div className="title-with-icon">
            <SolarIcon name="target-linear" size={16} />
            <strong>Next over runs</strong>
          </div>
          {targetOver ? (
            <span className="pill open-pill tabular">
              Innings {match.currentInnings}, Over {targetOver} open
            </span>
          ) : (
            <span className="pill locked-pill">
              <SolarIcon name="lock-keyhole-linear" size={12} /> Closed
            </span>
          )}
        </div>

        <p className="muted-xs">
          Score 10 points for an exact pick or 3 points for the neighbouring range. Picks lock as
          soon as the over starts.
        </p>

        {!user ? (
          <button type="button" className="btn-primary full-width" onClick={onRequireAuth}>
            Sign in to predict Over {targetOver ?? match.currentOver}
          </button>
        ) : existingForTarget ? (
          <div className="alert success" role="status">
            <SolarIcon name="check-circle-linear" size={15} />
            <span>
              Picked <strong>{existingForTarget.bucket}</strong> for Over {targetOver}, waiting for
              the over to finish.
            </span>
          </div>
        ) : !targetOver ? (
          <div className="muted-sm">No upcoming overs left to predict in this innings.</div>
        ) : (
          <div className="bucket-grid">
            {BUCKETS.map((b) => (
              <button
                key={b.value}
                type="button"
                className="bucket-btn"
                disabled={submitting || isOffline}
                onClick={() => handlePredict(b.value)}
              >
                <strong>{b.label}</strong>
                <span>{b.hint}</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="alert success" role="status">
            {success}
          </div>
        )}
      </div>

      {user && (
        <div className="sub-section">
          <h4 className="sub-title">Your picks</h4>
          {predictions.length === 0 ? (
            <p className="muted-xs">Choose a range above to place your first pick.</p>
          ) : (
            <div className="pred-history">
              {predictions.slice(0, 6).map((p) => (
                <div key={p.id} className="pred-row tabular">
                  <span>
                    Inn {p.innings}, Ov {p.over}: <strong>{p.bucket}</strong>
                  </span>
                  {p.status === 'scored' ? (
                    <span
                      className={`pts-badge ${
                        p.pointsAwarded === 10
                          ? 'exact'
                          : p.pointsAwarded === 3
                          ? 'close'
                          : 'miss'
                      }`}
                    >
                      {p.actualRuns} runs (+{p.pointsAwarded} pts)
                    </span>
                  ) : (
                    <span className="pts-badge pending">Waiting</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="sub-section">
        <div className="title-with-icon mb-xs">
          <SolarIcon name="medal-ribbon-star-linear" size={16} />
          <h4 className="sub-title">Leaderboard</h4>
        </div>

        {leaderboard.length === 0 ? (
          <p className="muted-xs">
            Rankings update live as soon as an over with fan picks finishes.
          </p>
        ) : (
          <div className="leaderboard-list">
            {leaderboard.slice(0, 10).map((entry) => (
              <div
                key={entry.userId}
                className={`lb-row tabular ${user?.id === entry.userId ? 'lb-me' : ''}`}
              >
                <span className="lb-rank">#{entry.rank}</span>
                <div className="lb-name">
                  <strong>{entry.name}</strong>
                  <small>
                    {entry.exactHits} exact, {entry.closeHits} close from {entry.totalPredictions}{' '}
                    picks
                  </small>
                </div>
                <span className="lb-pts">{entry.points} pts</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
