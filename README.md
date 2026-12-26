# CrickFlash — Real-Time Cricket Match Centre with AI

A mobile-first, full-stack real-time cricket match centre featuring sub-second WebSocket score fan-out, monotonic reconnect replay, custom local match creation & ball-by-ball admin scoring, CricketData.org live match sync, over predictions with live leaderboard, rate-limited & AI-moderated fan chat, grounded "Ask the Match" (with voice input), AI commentary & innings summaries, offline PWA caching, and wicket push notifications.

---

## Features

- **Sub-Second Live Feed & Gap-Free Reconnect (`WS /ws`):** Every delivery increments a strictly ordered integer `seq`. Reconnecting clients send `?since=<lastSeq>` and receive every missed delivery in order before live broadcasts resume.
- **Custom Local Matches + Official Scorer Console:** Admins can create local matches (`+ New Match`) with custom Team A / Team B names, auto-derived short codes, venue, overs (`1–50`), batting-first selection, manual scorer pad vs auto-simulation, and optional custom batter/bowler squads.
- **CricketData.org Live Match Sync:** Automatically pulls started international/league matches at startup and on viewer activity (default `120000ms`), paginates past page 0 (`offset=25/50`) when live matches sit deeper in `currentMatches`, preserves exact mid-innings totals/overs, and ranks live matches ahead of `demo` (with optional `SHOW_DEMO_MATCH=false`).
- **Over Predictions & Live Leaderboard:** Fans predict runs per over (`0-5`, `6-10`, `11+`) before the over starts (server-locked once delivery 1 lands, 1 pick per fan per over, `10` pts exact / `3` pts adjacent).
- **Moderated & Rate-Limited Fan Chat:** Realtime match chat capped at 5 accepted messages per 10 seconds (`HTTP 429`) with AI abuse moderation (`HTTP 422`).
- **Grounded AI Commentary, Summaries & Q&A:** Non-blocking one-line commentary per ball, 3-highlight AI innings summaries at innings end, and **Ask the Match** verified strictly against persisted `MatchFactSheet` stats via numeric grounding checks (refuses unrecorded player stats, career trivia, or predictions).
- **Motion, Themes & PWA:** GSAP + Lenis + `ScrollTrigger` broadcast animations (intro loading curtain, sparking flame+thunder PNG logo, boundary/wicket scoreboard flashes), Dark & Light modes, toggleable seasonal canvas overlays (`Winter snow`, `Fall maple`, `Spring blossom`, `Off`), Google OAuth2 Sign-In, wicket push alerts, and offline scorecard caching.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite PWA, GSAP (`gsap` + `ScrollTrigger`), Lenis smooth scroll, `@iconify/react` (bundled offline Solar icons).
- **Backend:** Node.js 22+, Express, TypeScript, native WebSockets (`ws`), JWT auth + Google OAuth2 PKCE (`google-auth-library`).
- **Storage & Scaling:** Built-in `node:sqlite` (WAL mode, zero setup) or PostgreSQL (`pg` / Neon); in-memory Pub/Sub & rate limiter or Redis (`ioredis`) for multi-instance fan-out.
- **AI Providers:** Google Gemini (`@google/genai`), Groq, OpenRouter, or deterministic local grounded engine (no API keys required to run locally).

---

## Quick Start (Local Development)

Works out of the box with Node.js 22+ and zero external databases or API keys:

```bash
# 1. Install dependencies
npm --prefix server install
npm --prefix client install

# 2. Optional: configure secrets & API keys
cp .env.example .env

# 3. Start both server (:4000 API/WS) and Vite client (:5173)
npm run dev
```

Open `http://localhost:5173`. (In dev mode, editing `.env` requires restarting `npm run dev` so the backend reloads environment variables.)

### Single-Port Production Build

```bash
npm run build
npm start
# Serves API + WebSocket + built client/dist PWA at http://localhost:4000
```

### Default Dev & Live Accounts

| Role | Email | Password |
|---|---|---|
| **Admin (Dev only)** | `admin@krikbuzz.live` | `Admin123!` |
| **Fan (Dev only)** | `fan@krikbuzz.live` | `Fan123!` |

- Public `POST /api/auth/signup` **always** assigns `role: "fan"` on the server (and Google Sign-In assigns `role: "fan"`).
- In `NODE_ENV=production` (e.g. `https://crickflash.onrender.com/`):
  - Default dev fan seeding is disabled, Vite strips the dev quick-login buttons from `client/dist`, and `seedDatabase()` purges leftover `fan@krikbuzz.live` or default `Admin123!` rows if upgrading a shared database.
  - Evaluators on the live URL can register fresh fan accounts via **Sign in → Sign up** (or Google Sign-In); admin actions require the deployment's configured `ADMIN_EMAIL` / `ADMIN_PASSWORD` and strong `JWT_SECRET` (`>= 24` chars).

---

## Feature Status

| Requirement | Area | Status | Notes |
|---|---|---|---|
| **M1** | Auth & Roles | Complete | `scrypt` + 7d JWT Bearer auth, server-enforced `fan`/`admin` roles, Google OAuth2 PKCE |
| **M2** | Live Feed & Scorecard | Complete | Atomic monotonic `seq`, `overs` on legal deliveries only, accurate run rate & cards |
| **M3** | Realtime WS + Replay | Complete | `WS /ws?matchId=<id>&since=<seq>` sub-second fan-out + race-free queue replay; 50-client SLA tested |
| **M4** | Predictions & Leaderboard | Complete | `0-5`, `6-10`, `11+` picks locked at over start (`UNIQUE` constraint), `10`/`3`/`0` live scoring |
| **M5** | Fan Chat & Moderation | Complete | 5 msgs / 10s sliding-window rate limit (`HTTP 429`) + two-tier AI moderation (`HTTP 422`) |
| **M6** | Grounded AI | Complete | Non-blocking per-ball commentary + `MatchFactSheet` Q&A with closed-world refusals & numeric checks |
| **M7** | Product Quality & UX | Complete | Responsive mobile-first PWA, loading/empty/error states, ARIA accessibility, themes & seasonal overlays |
| **G1** | Horizontal WS Scaling | Complete | Two API/WS nodes synced over `RedisPubSubBus` & Lua `RedisRateLimiter` in `docker-compose.yml` |
| **G2** | AI Innings Summary | Complete | 3-highlight grounded summary generated asynchronously when each innings completes |
| **Bonus** | Push, Offline PWA & Voice | Complete (Live) | Wicket browser push alerts, `localStorage` offline scorecard cache, Web Speech API voice Q&A, CricketData.org live sync & Admin Scorer Console |

---

## Environment Configuration

Copy [`.env.example`](./.env.example) to `.env` (already gitignored via [`.gitignore`](./.gitignore)):

| Variable | Default / Notes |
|---|---|
| `PORT` | `4000` |
| `JWT_SECRET` | Required strong secret (>= 24 chars) when `NODE_ENV=production` |
| `CORS_ORIGIN` | Comma-separated allowed origins in production (e.g. `https://crickflash.onrender.com`) |
| `DATABASE_URL` | Optional PostgreSQL URL (e.g. Neon `?sslmode=require`); overrides SQLite when set |
| `REDIS_URL` | Optional Redis URL for multi-instance WS Pub/Sub & distributed rate limits |
| `ENABLE_SIMULATOR` | `true` (`false` stops background simulated balls) |
| `SHOW_DEMO_MATCH` | `true` (set `false` to hide `demo` from `/api/matches`) |
| `PAUSE_SIMULATOR_WHEN_IDLE` | Auto-pauses simulator when 0 viewers are connected (`true` by default in prod) |
| `LLM_PROVIDER` | Auto-selected if key set, or `gemini` / `groq` / `openrouter` / `local` |
| `GEMINI_API_KEY` | Google AI Studio key (`GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_COMMENTARY_MODE=highlights`) |
| `CRICKETDATA_API_KEY` | CricketData.org API key (`CRICKETDATA_POLL_INTERVAL_MS=120000`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional Google OAuth2 Web Client credentials (`GOOGLE_CALLBACK_URL` auto-resolves if unset) |

---

## Free Production Deployment (Render + Neon)

Pre-configured in [`render.yaml`](./render.yaml):

1. **Neon PostgreSQL:** Create a free Neon database and copy its `DATABASE_URL` (`?sslmode=require`).
2. **Render Web Service:** Connect this GitHub repository on Render as a Blueprint or Web Service using [`render.yaml`](./render.yaml) (`npm --prefix server ci && npm --prefix client ci && npm run build`, start `npm start`, health check `/api/health`).
3. **Render Environment Variables:** Set `DATABASE_URL`, `CORS_ORIGIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus optional `GEMINI_API_KEY`, `CRICKETDATA_API_KEY`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`.
4. **Google OAuth Redirect URI (if enabled):** Add `https://<your-app>.onrender.com/api/auth/google/callback` to Authorized Redirect URIs in Google Cloud Console.

---

## Horizontal Scaling with Docker

Run two load-balanced API/WS instances backed by PostgreSQL, Redis Pub/Sub, and Nginx:

```bash
docker compose up --build
# Nginx gateway listens at http://localhost:8080 (load-balancing api-1 and api-2)
```

For single-container deployment, use the root [`Dockerfile`](./Dockerfile) exposing port `4000`.

---

## Testing

Automated tests run hermetically against SQLite and mocked external HTTP calls (skipping `.env`):

```bash
# Run all 20 tests (5 unit + 2 contract + 3 scale + 10 hardening)
npm test

# Individual suites
npm run test:unit
npm run test:contract
npm run test:scale
npm --prefix server run test:hardening
```

---

## API & WebSocket Contract

| Endpoint / Socket | Auth | Description |
|---|---|---|
| `GET /api/health` | Public | `{ status: "ok", instanceId, db, pubsub, aiProvider, connectedClients, ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (`role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/auth/me` | Bearer | Returns authenticated user profile |
| `GET /api/auth/providers` | Public | `{ google, googleToken, demoAccounts }` availability flags |
| `GET /api/auth/google` | Public | Browser OAuth 2.0 PKCE redirect flow (`POST /api/auth/google` for ID token, `POST /api/auth/google/exchange` for code) |
| `GET /api/matches` | Public | `{ matches, cricketDataEnabled, liveFeedLastSyncAt }` (live matches ranked first) |
| `POST /api/matches` | **Admin** | Create a local match with custom team names, short codes, overs, venue & optional rosters (`403` for fans) |
| `GET /api/matches/:id` | Public | Full match detail, batting/bowling scorecards, and innings summaries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` every ball with `seq > since` in order |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams live `{ type: "ball", seq, ... }` events |
| `GET /api/matches/:id/predictions` | Bearer | Current fan's predictions for the active cycle |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked once over begins |
| `GET /api/matches/:id/leaderboard` | Public | Live scored prediction rankings |
| `GET /api/matches/:id/chat` | Public | Recent match chat messages |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — 5 msgs/10s rate limit (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer, grounded, refused }` |
| `POST /api/matches/:id/simulate` | **Admin** | Record ball/extras/wicket, pause, resume, finish over, or reset cycle (`403` for fans) |
| `GET /api/matches/live-feed/status` | **Admin** | CricketData.org sync status and daily quota usage |
| `POST /api/matches/live-feed/sync` | **Admin** | Trigger immediate CricketData.org `currentMatches` sync |

---

## AI Usage Log

### Runtime AI Integration
- **Models & Fallback**: Configured for Google Gemini (`@google/genai`, default `gemini-3.5-flash-lite`), optional Groq (`llama-3.3-70b-versatile`) or OpenRouter (`google/gemini-2.0-flash-001`), plus a deterministic local grounded engine when external keys are omitted or time out (`2200ms`–`4500ms` request budgets).
- **Grounded Pipelines (`server/src/services/aiService.ts`)**:
  - `generateBallCommentary`: Async phase-2 single-line commentary strictly from the single ball payload; verified against extracted ball numbers so it never blocks `< 1s` WS fan-out.
  - `moderateChatMessage`: Obfuscated profanity/harassment normalization + optional LLM classifier (`HTTP 422`, without consuming rate-limit slots).
  - `answerMatchQuestion`: Precomputed `MatchFactSheet` summary + out-of-scope refusal filters + `hasOnlyGroundedNumbers()` numeric whitelist verification.
  - `generateInningsSummary`: Produces 3-highlight summaries when innings 1 or innings 2 completes.

### Development AI Assistance
- **Assistant**: Antigravity (Gemini) used during implementation for repository scaffolding, TypeScript backend/frontend coding, GSAP/Lenis motion integration, emblem & stadium visual asset generation, Docker/Render deployment config, regression/scale test authoring, and bug-fix verification.
- **Verification**: All generated code, API contracts, real-time `< 1s` fan-out at 50 clients, reconnect replay, numeric AI guardrails, and production security checks were validated locally with `npm run build` and `npm test` (20/20 passing).

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for deep dives on system architecture, data model, scaling, trade-offs, and AI numeric grounding guardrails.
