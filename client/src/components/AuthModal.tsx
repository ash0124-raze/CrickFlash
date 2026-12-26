import React, { useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import { PublicUser } from '../types';
import { SolarIcon } from './SolarIcon';

interface AuthModalProps {
  open: boolean;
  initialError?: string | null;
  onClose: () => void;
  onAuthenticated: (token: string, user: PublicUser) => void;
}

function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.73-2.47 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.15 7.21 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02c-.25-.73-.39-1.51-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.55 0 9.03 0 11.7s.37 4.15 1.03 5.46l4-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.85 1.03 7.24l4 3.14c.98-2.94 3.73-5.63 6.97-5.63z"
      />
    </svg>
  );
}

export function AuthModal({ open, initialError, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [demoAccountsEnabled, setDemoAccountsEnabled] = useState<boolean>(import.meta.env.DEV);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    if (!open) return;
    api
      .getAuthProviders()
      .then((res) => {
        setGoogleEnabled(res.google);
        setDemoAccountsEnabled(import.meta.env.DEV && res.demoAccounts !== false);
      })
      .catch(() => {
        setGoogleEnabled(false);
        setDemoAccountsEnabled(import.meta.env.DEV);
      });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function handleGoogleSignIn() {
    if (!googleEnabled) {
      setError(
        'Google Sign-In is not enabled yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env (or Render Environment).'
      );
      return;
    }
    const returnTo = encodeURIComponent(window.location.origin);
    window.location.assign(`/api/auth/google?returnTo=${returnTo}`);
  }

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
              {mode === 'login' ? 'Sign in to CrickFlash' : 'Join CrickFlash'}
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
            <SolarIcon name="close-circle-linear" size={18} />
          </button>
        </div>

        <button
          type="button"
          className="btn-google full-width"
          disabled={loading}
          onClick={handleGoogleSignIn}
        >
          <GoogleMark />
          <span>Continue with Google</span>
        </button>

        {googleEnabled === false && (
          <p className="muted-xs">
            Requires <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in your
            server environment.
          </p>
        )}

        <div className="auth-divider" aria-hidden="true">
          <span>or continue with email</span>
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
            Log in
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
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'signup' && (
            <label className="field">
              <span>Display name</span>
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
            {loading ? 'Signing in...' : mode === 'login' ? 'Log in' : 'Create fan account'}
          </button>
        </form>

        {import.meta.env.DEV && demoAccountsEnabled && (
          <div className="demo-accounts">
            <div className="muted-xs">Local test accounts (development only):</div>
            <div className="demo-btn-row">
              <button
                type="button"
                className="btn-secondary"
                disabled={loading}
                onClick={() => quickDemoLogin('fan@krikbuzz.live', 'Fan123!')}
              >
                <SolarIcon name="user-check-linear" size={14} /> Demo Fan
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={loading}
                onClick={() => quickDemoLogin('admin@krikbuzz.live', 'Admin123!')}
              >
                <SolarIcon name="shield-linear" size={14} /> Match Admin
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
