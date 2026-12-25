import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { AppConfig } from '../config.js';

export interface VerifiedGoogleProfile {
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export type GoogleTokenVerifier = (idToken: string) => Promise<VerifiedGoogleProfile>;

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 401
  ) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export class GoogleAuthService {
  private client: OAuth2Client | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly customVerifier?: GoogleTokenVerifier
  ) {
    if (config.googleClientId) {
      this.client = new OAuth2Client(
        config.googleClientId,
        config.googleClientSecret ?? undefined
      );
    }
  }

  isTokenVerificationEnabled(): boolean {
    return Boolean(this.customVerifier || this.config.googleClientId);
  }

  isOAuthFlowEnabled(): boolean {
    return Boolean(this.config.googleClientId && this.config.googleClientSecret);
  }

  buildAuthorizationUrl(params: {
    redirectUri: string;
    state: string;
    codeChallenge: string;
  }): string {
    if (!this.config.googleClientId) {
      throw new GoogleAuthError('Google Sign-In is not configured on the server', 501);
    }
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', this.config.googleClientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('access_type', 'online');
    url.searchParams.set('prompt', 'select_account');
    url.searchParams.set('state', params.state);
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  async verifyIdToken(idToken: string): Promise<VerifiedGoogleProfile> {
    if (this.customVerifier) {
      return this.customVerifier(idToken);
    }
    if (!this.client || !this.config.googleClientId) {
      throw new GoogleAuthError('Google Sign-In is not configured on the server', 501);
    }

    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.config.googleClientId,
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.sub || !payload.email) {
        throw new GoogleAuthError('Invalid Google token payload', 401);
      }
      if (payload.email_verified !== true) {
        throw new GoogleAuthError('Google email address must be verified', 403);
      }
      return {
        googleId: payload.sub,
        email: payload.email.toLowerCase(),
        name: payload.name?.trim() || payload.email.split('@')[0],
        avatarUrl: payload.picture ?? null,
      };
    } catch (err) {
      if (err instanceof GoogleAuthError) throw err;
      throw new GoogleAuthError('Invalid or expired Google ID token', 401);
    }
  }

  async exchangeCodeForUser(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<VerifiedGoogleProfile> {
    if (!this.config.googleClientId || !this.config.googleClientSecret) {
      throw new GoogleAuthError('Google OAuth is not configured on the server', 501);
    }

    const body = new URLSearchParams({
      code: params.code,
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: params.codeVerifier,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }).finally(() => clearTimeout(timer));

    const data = (await res.json().catch(() => ({}))) as {
      id_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !data.id_token) {
      throw new GoogleAuthError(
        data.error_description || data.error || 'Failed to exchange Google authorization code',
        401
      );
    }

    return this.verifyIdToken(data.id_token);
  }
}
