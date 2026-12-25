import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { PublicUser, Role, User } from '../types.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    ...(user.authProvider ? { authProvider: user.authProvider } : {}),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  };
}

export class AuthService {
  constructor(private readonly jwtSecret: string) {}

  signToken(user: PublicUser): string {
    const payload: AuthTokenPayload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    return jwt.sign(payload, this.jwtSecret, { expiresIn: '7d' });
  }

  verifyToken(token: string): PublicUser | null {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as AuthTokenPayload;
      if (!decoded || !decoded.sub || !decoded.role) return null;
      return {
        id: decoded.sub,
        email: decoded.email,
        name: decoded.name,
        role: decoded.role,
      };
    } catch {
      return null;
    }
  }

  extractBearerToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (!header) return null;
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
  }

  requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const token = this.extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required (Bearer token missing)' });
      return;
    }
    const user = this.verifyToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired authentication token' });
      return;
    }
    req.user = user;
    next();
  };

  optionalAuth = (req: Request, _res: Response, next: NextFunction): void => {
    const token = this.extractBearerToken(req);
    if (token) {
      const user = this.verifyToken(token);
      if (user) req.user = user;
    }
    next();
  };

  requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    this.requireAuth(req, res, () => {
      if (!req.user || req.user.role !== 'admin') {
        res.status(403).json({ error: 'Forbidden: admin role required' });
        return;
      }
      next();
    });
  };
}
