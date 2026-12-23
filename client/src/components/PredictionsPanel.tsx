import { useState } from 'react';
import { Award, CheckCircle2, Lock, Target } from 'lucide-react';
import { ApiError, api } from '../api';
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
  { value: '0-5', label: '0–5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6–10 runs', hint: 'Balanced' },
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
      setSuccess(`Locked ${bucket} for Innings ${match.currentInnings}, Over ${targetOver}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit prediction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-body stack-md">
      <div className="predict-card">
        <div className="predict-head">
          <div className="title-with-icon">
            <Target size={16} />
            <strong>Next Over Predictor</strong>
          </div>
          {targetOver ? (
            <span className="pill open-pill tabular">
              Inn {match.currentInnings} · Over {targetOver} Open
            </span>
          ) : (
            <span className="pill locked-pill">
              <Lock size={12} /> Final Over
            </span>
          )}
        </div>

        <p className="muted-xs">
          10 pts for exact bucket · 3 pts for adjacent bucket · Locks automatically on first ball.
        </p>

        {!user ? (
          <button type="button" className="btn-primary full-width" onClick={onRequireAuth}>
            Sign in to predict Over {targetOver ?? match.currentOver}
          </button>
        ) : existingForTarget ? (
          <div className="alert success" role="status">
            <CheckCircle2 size={15} />
            <span>
              Your pick for Over {targetOver}: <strong>{existingForTarget.bucket}</strong> (waiting
              for over completion)
            </span>
          </div>
        ) : !targetOver ? (
          <div className="muted-sm">No upcoming over left to predict in this innings.</div>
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
          <h4 className="sub-title">Your Predictions (Cycle #{match.currentCycle})</h4>
          {predictions.length === 0 ? (
            <p className="muted-xs">No predictions placed in this cycle yet.</p>
          ) : (
            <div className="pred-history">
              {predictions.slice(0, 6).map((p) => (
                <div key={p.id} className="pred-row tabular">
                  <span>
                    Inn {p.innings} · Ov {p.over} · Pick <strong>{p.bucket}</strong>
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
                      {p.actualRuns}r ({p.actualBucket}) · +{p.pointsAwarded} pts
                    </span>
                  ) : (
                    <span className="pts-badge pending">Pending</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="sub-section">
        <div className="title-with-icon mb-xs">
          <Award size={16} />
          <h4 className="sub-title">Live Leaderboard</h4>
        </div>

        {leaderboard.length === 0 ? (
          <p className="muted-xs">
            Leaderboard updates live once overs with fan predictions complete.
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
                    {entry.exactHits} exact · {entry.closeHits} close · {entry.totalPredictions}{' '}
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
