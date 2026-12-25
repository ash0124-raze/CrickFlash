import { NextFunction, Request, Response } from 'express';
import { AppConfig } from '../config.js';

export function securityHeadersMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    // Allow microphone on same origin for Voice "Ask the Match" while denying camera & geo
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "connect-src 'self' ws: wss:",
        "font-src 'self' data:",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
      ].join('; ')
    );

    if (config.isProd && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
  };
}

export function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  config: AppConfig
): boolean {
  // Non-browser clients (curl, server-to-server, Node test ws clients) omit Origin
  if (!origin) return true;

  const normalized = origin.trim().replace(/\/+$/, '');
  if (config.corsOrigins.length > 0) {
    return config.corsOrigins.includes(normalized);
  }

  // Same-origin check when CORS_ORIGIN is not explicitly expanded
  try {
    const parsedOrigin = new URL(normalized);
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
    if (!config.isProd) {
      return (
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '127.0.0.1'
      );
    }
  } catch {
    return false;
  }

  return false;
}
