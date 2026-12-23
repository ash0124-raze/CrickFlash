# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, full-stack real-time cricket match centre featuring sub-second WebSocket score fan-out, gap-free reconnect replay, over predictions with live scoring & leaderboard, rate-limited & AI-moderated fan chat, non-blocking AI ball commentary, grounded "Ask the Match" (with Voice input), AI innings summaries, offline PWA support, and wicket push notifications.

---

## Quick Start (Zero External Dependencies)

Works out of the box on Windows, macOS, and Linux with Node.js 22+ (uses Node's built-in `node:sqlite` in WAL mode + in-memory Pub/Sub when `DATABASE_URL` and `REDIS_URL` are not set).

```bash
# 1. Install dependencies
npm --prefix server install
npm --prefix client install

# 2. Run dev mode (API + WebSocket on :4000, Vite PWA on :5173)
npm run dev
```

Open `http://localhost:5173` on desktop or mobile viewport.

### Production / Single-Port Build

```bash
npm run build
npm start
# Serves API + WebSocket + built PWA at http://localhost:4000
```

### Seeded Test Accounts

| Role | Email | Password |
|---|---|---|
| **Admin** | `admin@krikbuzz.live` | `Admin123!` |
| **Fan** | `fan@krikbuzz.live` | `Fan123!` |

Public `POST /api/auth/signup` **always** assigns `role: "fan"` on the server regardless of request payload.

---

## Horizontal Scaling with Docker (2 API/WS Instances + Redis + Postgres + Nginx)

```bash
docker compose up --build
# Gateway listens at http://localhost:8080 (load-balancing api-1 and api-2)
```

- `api-1` runs with `ENABLE_SIMULATOR=true` (designated simulator leader).
- `api-2` runs with `ENABLE_SIMULATOR=false` (receives simulated balls & chat over Redis Pub/Sub and fans out to its connected WebSocket clients).
- Both share PostgreSQL (`DATABASE_URL`) and Redis (`REDIS_URL`) for atomic sequence ordering, Pub/Sub fan-out, and distributed sliding-window rate limiting.

---

## Enabling External LLM Providers (Optional)

By default, Krikbuzz Live uses a deterministic, strictly grounded local AI engine so tests and local runs work without API keys. To enable live LLM generation:

```env
# Option 1: Google Gemini (@google/genai)
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.5-flash-lite

# Option 2: Groq
LLM_PROVIDER=groq
GROQ_API_KEY=your_key_here

# Option 3: OpenRouter
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=your_key_here
```

Even when an external LLM is enabled, all Q&A outputs pass through a **Numeric Verification Guardrail** against the database-computed `MatchFactSheet` so invented stats are automatically rejected.

---

## Testing

```bash
# Run all suites (unit + API/WS contract + 50-client & multi-instance scale)
npm test

# Individual suites
npm run test:unit
npm run test:contract
npm run test:scale
```

---

## API & WebSocket Contract

| Endpoint / Socket | Auth | Description |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok", instanceId, db, pubsub, ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (`role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/auth/me` | Bearer | Current authenticated user |
| `GET /api/matches` | Public | Live matches + scoreboard summaries (includes `demo`) |
| `GET /api/matches/:id` | Public | Full match detail, batting/bowling scorecards, summaries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` every ball with `seq > since` in order |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked on over start |
| `GET /api/matches/:id/leaderboard` | Public | Live scored prediction rankings |
| `GET /api/matches/:id/chat` | Public | Recent match chat messages |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — 5 msgs/10s rate limit (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer, grounded, refused }` |
| `POST /api/matches/:id/simulate` | **Admin** | Trigger ball/over/pause/resume/reset (`403` for fans) |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for deep-dive explanations of every distributed systems and AI design decision.
