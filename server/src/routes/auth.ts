import { Router } from 'express';
import { ConflictError, MatchStore } from '../db/store.js';
import { AuthService, hashPassword, toPublicUser, verifyPassword } from '../services/authService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter(store: MatchStore, auth: AuthService): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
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

  router.get('/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
