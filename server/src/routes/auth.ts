import crypto from 'node:crypto';
import { Request, Router } from 'express';
import jwt from 'jsonwebtoken';
import { AppConfig } from '../config.js';
import { ConflictError, MatchStore } from '../db/store.js';
import { isOriginAllowed } from '../middleware/security.js';
import { AuthService, hashPassword, toPublicUser, verifyPassword } from '../services/authService.js';
import { createPkcePair, GoogleAuthError, GoogleAuthService } from '../services/googleAuth.js';
import { RateLimiter } from '../services/rateLimiter.js';
import { PublicUser } from '../types.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OAUTH_COOKIE_NAME = 'kb_oauth_nonce';

interface OAuthStatePayload {
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  callbackUrl: string;
}

interface PendingExchangeEntry {
  token: string;
  user: PublicUser;
  expiresAt: number;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function resolveReturnOrigin(req: Request, config: AppConfig, candidate?: string): string {
  const fallbackOrigin = `${req.protocol}://${req.get('host')}`;
  if (!candidate) return fallbackOrigin;
  try {
    const parsed = new URL(candidate);
    const origin = parsed.origin;
    if (isOriginAllowed(origin, req.get('host'), config)) {
      return origin;
    }
  } catch {
    // ignore malformed origin
  }
  return fallbackOrigin;
}

export function createAuthRouter(
  store: MatchStore,
  auth: AuthService,
  rateLimiter: RateLimiter,
  config: AppConfig,
  googleAuth: GoogleAuthService
): Router {
  const router = Router();
  const pendingExchanges = new Map<string, PendingExchangeEntry>();

  const checkAuthRateLimit = async (req: { ip?: string; socket?: { remoteAddress?: string } }) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return rateLimiter.consume(`auth:${ip}`, config.authRateLimitMax, 15 * 60 * 1000);
  };

  const pruneExpiredExchanges = () => {
    const now = Date.now();
    for (const [k, v] of pendingExchanges.entries()) {
      if (v.expiresAt <= now) pendingExchanges.delete(k);
    }
  };

  router.get('/providers', (_req, res) => {
    res.json({
      google: googleAuth.isOAuthFlowEnabled(),
      googleToken: googleAuth.isTokenVerificationEnabled(),
      demoAccounts: !config.isProd,
    });
  });

  router.post('/signup', async (req, res, next) => {
    try {
      const rl = await checkAuthRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Too many authentication attempts. Please try again later.',
          retryAfterMs: rl.retryAfterMs,
        });
        return;
      }

      const { email, password, name } = (req.body ?? {}) as {
        email?: unknown;
        password?: unknown;
        name?: unknown;
      };

      if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
        res.status(400).json({ error: 'Valid email is required' });
        return;
      }
      if (typeof password !== 'string' || password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters' });
        return;
      }
      if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 60) {
        res.status(400).json({ error: 'Name must be between 1 and 60 characters' });
        return;
      }

      // Security: public signup ALWAYS creates a 'fan' regardless of any client-supplied role field
      const user = await store.createUser({
        email: email.trim().toLowerCase(),
        name: name.trim(),
        passwordHash: hashPassword(password),
        role: 'fan',
      });

      const publicUser = toPublicUser(user);
      const token = auth.signToken(publicUser);
      res.status(201).json({ token, user: publicUser });
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const rl = await checkAuthRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Too many login attempts. Please try again later.',
          retryAfterMs: rl.retryAfterMs,
        });
        return;
      }

      const { email, password } = (req.body ?? {}) as {
        email?: unknown;
        password?: unknown;
      };

      if (typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Email and password are required' });
        return;
      }

      const user = await store.findUserByEmail(email.trim().toLowerCase());
      if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const publicUser = toPublicUser(user);
      const token = auth.signToken(publicUser);
      res.json({ token, user: publicUser });
    } catch (err) {
      next(err);
    }
  });

  // Direct ID token verification endpoint (for Google Identity Services or mobile clients)
  router.post('/google', async (req, res, next) => {
    try {
      const rl = await checkAuthRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Too many login attempts. Please try again later.',
          retryAfterMs: rl.retryAfterMs,
        });
        return;
      }

      const body = (req.body ?? {}) as { idToken?: unknown; credential?: unknown };
      const rawToken =
        typeof body.idToken === 'string'
          ? body.idToken
          : typeof body.credential === 'string'
          ? body.credential
          : null;

      if (!rawToken || !rawToken.trim()) {
        res.status(400).json({ error: 'Google idToken or credential is required' });
        return;
      }

      const profile = await googleAuth.verifyIdToken(rawToken.trim());
      const user = await store.upsertGoogleUser(profile);
      const publicUser = toPublicUser(user);
      const token = auth.signToken(publicUser);
      res.json({ token, user: publicUser });
    } catch (err) {
      if (err instanceof GoogleAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  // Browser OAuth 2.0 Authorization Code + PKCE entry point
  router.get('/google', async (req, res) => {
    const returnTo = resolveReturnOrigin(
      req,
      config,
      typeof req.query.returnTo === 'string' ? req.query.returnTo : undefined
    );

    if (!googleAuth.isOAuthFlowEnabled()) {
      res.redirect(
        `${returnTo}/?auth_error=${encodeURIComponent(
          'Google Sign-In requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.'
        )}`
      );
      return;
    }

    const callbackUrl = config.googleCallbackUrl || `${returnTo}/api/auth/google/callback`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const { codeVerifier, codeChallenge } = createPkcePair();

    const state = jwt.sign(
      { nonce, codeVerifier, returnTo, callbackUrl } satisfies OAuthStatePayload,
      config.jwtSecret,
      { expiresIn: '10m' }
    );

    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(OAUTH_COOKIE_NAME, nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean(isHttps),
      path: '/api/auth/google',
      maxAge: 600_000,
    });

    const authUrl = googleAuth.buildAuthorizationUrl({
      redirectUri: callbackUrl,
      state,
      codeChallenge,
    });
    res.redirect(authUrl);
  });

  // OAuth 2.0 callback from Google
  router.get('/google/callback', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[OAUTH_COOKIE_NAME];
    res.clearCookie(OAUTH_COOKIE_NAME, { path: '/api/auth/google' });

    const stateRaw = typeof req.query.state === 'string' ? req.query.state : '';
    let statePayload: OAuthStatePayload | null = null;
    try {
      statePayload = jwt.verify(stateRaw, config.jwtSecret) as OAuthStatePayload;
    } catch {
      statePayload = null;
    }

    const returnTo = resolveReturnOrigin(req, config, statePayload?.returnTo);

    if (typeof req.query.error === 'string') {
      res.redirect(
        `${returnTo}/?auth_error=${encodeURIComponent('Google sign-in was cancelled.')}`
      );
      return;
    }

    if (!statePayload || !cookieNonce || !safeEqual(statePayload.nonce, cookieNonce)) {
      res.redirect(
        `${returnTo}/?auth_error=${encodeURIComponent(
          'Invalid or expired Google sign-in session. Please try again.'
        )}`
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      res.redirect(
        `${returnTo}/?auth_error=${encodeURIComponent('Missing Google authorization code.')}`
      );
      return;
    }

    try {
      const profile = await googleAuth.exchangeCodeForUser({
        code,
        codeVerifier: statePayload.codeVerifier,
        redirectUri: statePayload.callbackUrl,
      });

      const user = await store.upsertGoogleUser(profile);
      const publicUser = toPublicUser(user);
      const token = auth.signToken(publicUser);

      pruneExpiredExchanges();
      const oneTimeCode = crypto.randomBytes(24).toString('hex');
      pendingExchanges.set(oneTimeCode, {
        token,
        user: publicUser,
        expiresAt: Date.now() + 60_000,
      });

      res.redirect(`${returnTo}/?oauth_code=${encodeURIComponent(oneTimeCode)}`);
    } catch (err) {
      const msg =
        err instanceof GoogleAuthError ? err.message : 'Google authentication failed.';
      res.redirect(`${returnTo}/?auth_error=${encodeURIComponent(msg)}`);
    }
  });

  // One-time exchange from redirect code -> Bearer token (keeps real JWT out of URLs)
  router.post('/google/exchange', async (req, res) => {
    pruneExpiredExchanges();
    const { code } = (req.body ?? {}) as { code?: unknown };
    if (typeof code !== 'string' || !code.trim()) {
      res.status(400).json({ error: 'Exchange code is required' });
      return;
    }
    const entry = pendingExchanges.get(code.trim());
    if (!entry) {
      res.status(401).json({ error: 'Invalid or expired OAuth exchange code' });
      return;
    }
    pendingExchanges.delete(code.trim());
    res.json({ token: entry.token, user: entry.user });
  });

  router.get('/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
