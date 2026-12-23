import React, { useEffect, useState } from 'react';
import { X, Shield, UserCheck } from 'lucide-react';
import { ApiError, api } from '../api';
import { PublicUser } from '../types';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: PublicUser) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signup(email, password, name)
          : await api.login(email, password);
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function quickDemoLogin(demoEmail: string, demoPassword: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(demoEmail, demoPassword);
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Quick login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="auth-modal-title">
              {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Join Krikbuzz Live'}
            </h2>
            <p className="muted-sm">
              Predict overs, climb the leaderboard, and join live fan chat.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close authentication modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="segmented-tabs" role="tablist" aria-label="Auth mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Log In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'signup' && (
            <label className="field">
              <span>Display Name</span>
              <input
                type="text"
                required
                minLength={1}
                maxLength={60}
                placeholder="e.g. Rohit Fan"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
              />
            </label>
          )}

          <label className="field">
            <span>Email</span>
            <input
              type="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>

          <label className="field">
            <span>Password</span>
            <input
              type="password"
              required
              minLength={6}
              placeholder="Minimum 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            />
          </label>

          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn-primary full-width" disabled={loading}>
            {loading ? 'Authenticating...' : mode === 'login' ? 'Log In' : 'Create Fan Account'}
          </button>
        </form>

        <div className="demo-accounts">
          <div className="muted-xs">Quick test accounts (seeded on server):</div>
          <div className="demo-btn-row">
            <button
              type="button"
              className="btn-secondary"
              disabled={loading}
              onClick={() => quickDemoLogin('fan@krikbuzz.live', 'Fan123!')}
            >
              <UserCheck size={14} /> Demo Fan
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={loading}
              onClick={() => quickDemoLogin('admin@krikbuzz.live', 'Admin123!')}
            >
              <Shield size={14} /> Match Admin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
