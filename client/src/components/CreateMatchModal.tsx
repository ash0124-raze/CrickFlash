import { FormEvent, useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import { MatchDetailView } from '../types';
import { SolarIcon } from './SolarIcon';

interface CreateMatchModalProps {
  open: boolean;
  token: string;
  onClose: () => void;
  onCreated: (match: MatchDetailView) => void;
}

function autoShortCode(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 4);
  }
  return (words[0] || '').toUpperCase().slice(0, 3);
}

const PRESET_OVERS = [5, 10, 20, 50] as const;

export function CreateMatchModal({
  open,
  token,
  onClose,
  onCreated,
}: CreateMatchModalProps) {
  const [teamA, setTeamA] = useState('');
  const [teamAShort, setTeamAShort] = useState('');
  const [shortAEdited, setShortAEdited] = useState(false);

  const [teamB, setTeamB] = useState('');
  const [teamBShort, setTeamBShort] = useState('');
  const [shortBEdited, setShortBEdited] = useState(false);

  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [oversLimit, setOversLimit] = useState<number>(20);
  const [battingFirst, setBattingFirst] = useState<'teamA' | 'teamB'>('teamA');
  const [autoSimulate, setAutoSimulate] = useState(false);

  const [showRosters, setShowRosters] = useState(false);
  const [teamABatters, setTeamABatters] = useState('');
  const [teamABowlers, setTeamABowlers] = useState('');
  const [teamBBatters, setTeamBBatters] = useState('');
  const [teamBBowlers, setTeamBBowlers] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  function handleTeamAChange(val: string) {
    setTeamA(val);
    if (!shortAEdited) setTeamAShort(autoShortCode(val));
  }

  function handleTeamBChange(val: string) {
    setTeamB(val);
    if (!shortBEdited) setTeamBShort(autoShortCode(val));
  }

  function resetForm() {
    setTeamA('');
    setTeamAShort('');
    setShortAEdited(false);
    setTeamB('');
    setTeamBShort('');
    setShortBEdited(false);
    setTitle('');
    setVenue('');
    setOversLimit(20);
    setBattingFirst('teamA');
    setAutoSimulate(false);
    setShowRosters(false);
    setTeamABatters('');
    setTeamABowlers('');
    setTeamBBatters('');
    setTeamBBowlers('');
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanA = teamA.trim();
    const cleanB = teamB.trim();
    if (cleanA.length < 2 || cleanB.length < 2) {
      setError('Please enter valid names for both Team A and Team B.');
      return;
    }
    if (cleanA.toLowerCase() === cleanB.toLowerCase()) {
      setError('Team A and Team B must have different names.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.createMatch(
        {
          teamA: cleanA,
          teamB: cleanB,
          teamAShort: teamAShort.trim() || undefined,
          teamBShort: teamBShort.trim() || undefined,
          title: title.trim() || undefined,
          venue: venue.trim() || undefined,
          oversLimit,
          battingFirst,
          autoSimulate,
          teamABatters: teamABatters.trim() || undefined,
          teamABowlers: teamABowlers.trim() || undefined,
          teamBBatters: teamBBatters.trim() || undefined,
          teamBBowlers: teamBBowlers.trim() || undefined,
        },
        token
      );
      resetForm();
      onCreated(res.match);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create match');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-match-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <div>
            <h2 id="create-match-title">Create Local Match</h2>
            <p className="muted-sm">
              Set custom team names, overs, and optional player squads to score live.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close create match modal"
          >
            <SolarIcon name="close-circle-linear" size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="team-pair-grid">
            <div className="team-box">
              <span className="pad-label">Team A</span>
              <div className="field-row-team">
                <label className="field">
                  <span>Team Name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    placeholder="e.g. Mumbai Strikers"
                    value={teamA}
                    onChange={(e) => handleTeamAChange(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Short</span>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="MS"
                    value={teamAShort}
                    onChange={(e) => {
                      setShortAEdited(true);
                      setTeamAShort(e.target.value.toUpperCase());
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="team-box">
              <span className="pad-label">Team B</span>
              <div className="field-row-team">
                <label className="field">
                  <span>Team Name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    placeholder="e.g. Delhi Chargers"
                    value={teamB}
                    onChange={(e) => handleTeamBChange(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Short</span>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="DC"
                    value={teamBShort}
                    onChange={(e) => {
                      setShortBEdited(true);
                      setTeamBShort(e.target.value.toUpperCase());
                    }}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="field-row-2">
            <label className="field">
              <span>Match Title (optional)</span>
              <input
                type="text"
                maxLength={120}
                placeholder={
                  teamA.trim() && teamB.trim()
                    ? `${teamA.trim()} vs ${teamB.trim()}`
                    : 'Auto: Team A vs Team B'
                }
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Venue (optional)</span>
              <input
                type="text"
                maxLength={100}
                placeholder="Local Cricket Ground"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
              />
            </label>
          </div>

          <div className="field-row-2">
            <div className="field">
              <span>Overs per innings</span>
              <div className="overs-chip-row">
                {PRESET_OVERS.map((ov) => (
                  <button
                    key={ov}
                    type="button"
                    className={`overs-chip ${oversLimit === ov ? 'active' : ''}`}
                    onClick={() => setOversLimit(ov)}
                  >
                    {ov} ov
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={50}
                  aria-label="Custom overs limit"
                  className="overs-num-input tabular"
                  value={oversLimit}
                  onChange={(e) =>
                    setOversLimit(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                  }
                />
              </div>
            </div>

            <div className="field">
              <span>Batting First</span>
              <div className="segmented-tabs" role="radiogroup" aria-label="Batting first team">
                <button
                  type="button"
                  role="radio"
                  aria-checked={battingFirst === 'teamA'}
                  className={battingFirst === 'teamA' ? 'active' : ''}
                  onClick={() => setBattingFirst('teamA')}
                >
                  {teamAShort.trim() || teamA.trim() || 'Team A'}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={battingFirst === 'teamB'}
                  className={battingFirst === 'teamB' ? 'active' : ''}
                  onClick={() => setBattingFirst('teamB')}
                >
                  {teamBShort.trim() || teamB.trim() || 'Team B'}
                </button>
              </div>
            </div>
          </div>

          <div className="field">
            <span>Scoring Control</span>
            <div className="segmented-tabs" role="radiogroup" aria-label="Scoring mode">
              <button
                type="button"
                role="radio"
                aria-checked={!autoSimulate}
                className={!autoSimulate ? 'active' : ''}
                onClick={() => setAutoSimulate(false)}
              >
                Manual Scorer Pad
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={autoSimulate}
                className={autoSimulate ? 'active' : ''}
                onClick={() => setAutoSimulate(true)}
              >
                Auto-Simulate Balls
              </button>
            </div>
          </div>

          <div>
            <button
              type="button"
              className="btn-secondary btn-xs roster-toggle"
              onClick={() => setShowRosters((v) => !v)}
              aria-expanded={showRosters}
            >
              {showRosters ? 'Hide custom player names' : '+ Optional: write custom player names'}
            </button>

            {showRosters && (
              <div className="team-pair-grid mt-sm">
                <div className="team-box">
                  <span className="pad-label">{teamA.trim() || 'Team A'} Squad (comma-separated)</span>
                  <label className="field">
                    <span>Batters (in batting order)</span>
                    <textarea
                      rows={2}
                      placeholder="e.g. Aarav, Rohan, Vikram, Kabir..."
                      value={teamABatters}
                      onChange={(e) => setTeamABatters(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Bowlers</span>
                    <input
                      type="text"
                      placeholder="e.g. Ishan, Siddharth, Arjun"
                      value={teamABowlers}
                      onChange={(e) => setTeamABowlers(e.target.value)}
                    />
                  </label>
                </div>

                <div className="team-box">
                  <span className="pad-label">{teamB.trim() || 'Team B'} Squad (comma-separated)</span>
                  <label className="field">
                    <span>Batters (in batting order)</span>
                    <textarea
                      rows={2}
                      placeholder="e.g. Karthik, Dev, Pranav, Nikhil..."
                      value={teamBBatters}
                      onChange={(e) => setTeamBBatters(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Bowlers</span>
                    <input
                      type="text"
                      placeholder="e.g. Harsh, Varun, Sameer"
                      value={teamBBowlers}
                      onChange={(e) => setTeamBBowlers(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? 'Creating match...' : 'Create Match & Start Scoring'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
