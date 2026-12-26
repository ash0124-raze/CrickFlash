# CrickFlash (Krikbuzz Live) — System Architecture & Engineering Walkthrough

This document explains **why** CrickFlash is architected the way it is, the concrete engineering problems solved, the relational data model, key design trade-offs, and how to scale systems like this in production.

---

## 1. High-Level System Architecture

```
                ┌──────────────────────────────────────┐
                │   Mobile-First React PWA Client      │
                │  Scoreboard · Feed · Predict · Chat  │
                │  Voice Ask-AI · SW Offline Cache     │
                └──────────┬──────────────────┬────────┘
                           │ REST / HTTPS     │ WebSocket (/ws?matchId=...&since=...)
                           ▼                  ▼
                ┌──────────────────────────────────────┐
                │        Nginx / Load Balancer         │
                └──────────┬──────────────────┬────────┘
                           │                  │
              ┌────────────▼───────┐  ┌───────▼────────────┐
              │   API + WS Node 1  │  │  API + WS Node 2   │
              │  (Leader Simulator)│  │   (Worker Node)    │
              └─────┬──────────┬───┘  └───┬──────────┬─────┘
                    │          │          │          │
        Publishes   │          │          │          │ Subscribes
        events      │          ▼          ▼          │
                    │   ┌────────────────────────┐   │
                    └──►│  Redis Pub/Sub & Rate  │◄──┘
                        │  Limiter (Lua Sliding) │
                        └────────────────────────┘
                                    │
                                    ▼
                        ┌────────────────────────┐
                        │  PostgreSQL / SQLite   │
                        │  ACID Sequence & State │
                        └────────────────────────┘
```

---

## 2. How a Reconnecting Fan Gets Missed Balls (Zero Gaps, Zero Duplicates)

When a mobile fan enters an elevator at `seq = 42`, balls `43, 44, 45` happen while offline. Then they reconnect with `/ws?matchId=demo&since=42` — **right at the exact millisecond ball `46` is bowled**.

A naive implementation queries `SELECT * FROM balls WHERE seq > 42` *first*, then registers the WebSocket listener. Any ball published during that async database query (`ball 46`) is **lost forever**!

### Our Race-Free Protocol (`server/src/services/wsHub.ts`)
1. **Register & Buffer First**: As soon as the WebSocket opens, register `session` inside `clientsByMatch` with `isReplaying = true` and subscribe to the match's Pub/Sub channel **before** querying the database.
2. **Buffer Live Events**: Any live event arriving on Pub/Sub while `isReplaying === true` is pushed into `session.queue` instead of being written directly to the socket.
3. **Replay Missed Balls**: Query `getBallsSince(matchId, sinceSeq)` ordered by `seq ASC`, sending each missed ball and advancing `session.lastSentSeq = ball.seq`.
4. **Deduplicated Drain**: Drain `session.queue` synchronously. Any queued `"ball"` whose `seq <= session.lastSentSeq` is skipped (deduplicated!), and newer ones (`seq > lastSentSeq`) are sent in strict order.
5. **Switch to Live**: Set `session.isReplaying = false` and emit `{ type: "sync", lastSeq }`.

Because JS drains `session.queue` without yielding to the event loop, the handoff from DB snapshot to live stream is **atomic** on that instance.

---

## 3. Keeping Live Fan-Out Under 1 Second While Running AI (`M3` + `M6a`)

LLM calls take 300ms–2,500ms (and can stall or rate-limit). Putting `await generateCommentary()` inside the ball simulation hot path would violate the `< 1s` SLA.

### Two-Phase Async Enrichment (`server/src/engine/simulator.ts`)
- **Phase 1 (Hot Path, ~5–15ms)**:
  - Lock match row in DB (`BEGIN IMMEDIATE` in SQLite / `SELECT ... FOR UPDATE` in Postgres).
  - Assign monotonic `seq = last_seq + 1`, compute pure cricket scoreboard (`overs` counting legal balls only, `runRate`, batting/bowling figures), score finished-over predictions, commit!
  - Publish `{ type: "ball", seq, ball, match }` immediately via Pub/Sub.
  - Inside `WsHub.dispatchEvent`, serialize the JSON **once** per match tick and write the same string buffer to all connected clients.
- **Phase 2 (Non-Blocking Background Worker)**:
  - Asynchronously generate 1 line of commentary strictly from the single ball record (with a 2.2s timeout and deterministic fallback).
  - Update `balls.commentary` in DB and publish `{ type: "commentary", seq, commentary }`.

---

## 4. Stopping the AI From Inventing Stats (`M6b`)

LLMs naturally hallucinate cricket trivia (e.g., Virat Kohli's career ODI runs) or miscount totals when asked to sum 120 raw ball JSONs.

### Three-Layer Grounding Defense (`server/src/services/aiService.ts`)
1. **Computed Fact Sheet (`buildMatchFactSheet`)**: SQL + deterministic cricket state aggregator pre-computes exact totals, strike rates, economies, top scorers, top wicket-takers, and over totals. The LLM never performs arithmetic.
2. **Closed-World Refusal Rules**: Out-of-scope questions (career history, weather, future match winner predictions, players not in the match) are refused explicitly instead of guessed.
3. **Post-Generation Numeric Verification Guardrail**: `collectAllowedNumbers(factSheet)` builds a strict set of every number present in the DB fact sheet. `hasOnlyGroundedNumbers(llmReply, allowed)` parses every numeric token in the LLM response; if **any** ungrounded number appears, the response is rejected and replaced by the deterministic grounded answer or refusal.

---

## 5. Prediction Locking, Concurrency & Looping Demo Match (`M4`)

- **Locking**: A prediction for `(innings, over)` is allowed only while `0` balls exist in `(match_id, cycle, innings, over)` and the innings/match has not ended.
- **One Prediction Per Fan Per Over**: Enforced in SQL via `UNIQUE(match_id, cycle, user_id, innings, over)`, returning `409 Conflict` on duplicates.
- **Looping Forever Without Breaking Monotonic `seq`**: The `demo` match increments `current_cycle` when Innings 2 ends so the scoreboard resets cleanly to `0/0 (0.0 ov)`, while `seq` **never resets** (`72 → 73 → 74...`). That guarantees connected clients and `since=<seq>` reconnects always see strictly increasing sequence numbers.

---

## 6. Fan Chat Rate Limiting & Moderation (`M5`)

1. **Burst Guard** (`12 requests / 10s`) protects the AI moderator from spam DoS.
2. **Sliding-Window Chat Limiter** (`5 accepted messages / 10s` per user per match) runs **before** AI moderation and returns `429 Too Many Requests` with `Retry-After`. When backed by Redis, an atomic Lua sorted-set script enforces the exact limit across multiple API servers.
3. **Two-Tier AI Moderation** checks obfuscated slurs/profanity/threats deterministically first, then optional LLM classification, blocking abuse with `HTTP 422` without consuming one of the user's 5 valid chat slots.

---

## 7. Walkthrough Deep-Dive: What Breaks First at 100,000 Fans?

If 100,000 fans open the same match simultaneously, here is the exact order in which bottlenecks appear and how we address them:

1. **Single-Process Socket & File Descriptor Limits (~10k–50k connections)**:
   - One Node process runs out of OS file descriptors (`ulimit -n`), event-loop bandwidth, and per-socket TLS/WS memory (~30–60 KB/socket = ~3–6 GB RAM).
   - *Fix*: Run multiple stateless WebSocket Gateway nodes behind a layer-4/7 load balancer (Nginx/Envoy) connected via **Redis Pub/Sub** (implemented in `RedisPubSubBus` + `docker-compose.yml`).
2. **Per-Fan `JSON.stringify` Serialization & Fan-Out CPU Spikes**:
   - Calling `JSON.stringify` 100,000 times per ball burns CPU.
   - *Fix*: Serialize once per match event per gateway instance (already implemented in `WsHub.dispatchEvent`), and drop/trim heavy `match.recentBalls` payload in WS fan-out or send compact deltas.
3. **Reconnect Stampede ("Thundering Herd")**:
   - If a gateway restarts or cell network flaps, 50,000 fans simultaneously hit `GET /api/matches/demo` and `/ws?since=...` → hammering PostgreSQL with 50,000 identical `SELECT * FROM balls` queries!
   - *Fix*: Cache recent `balls` ring buffer and match scorecard snapshot in **Redis** (`ZRANGE` / JSON key updated once on write) + add randomized jitter to client reconnect backoff.
4. **Slow Consumers / Backpressure**:
   - Mobile clients on 2G/3G networks fill `ws.bufferedAmount` in Node heap, causing OOM crashes.
   - *Fix*: Check `ws.bufferedAmount` before sending; drop/disconnect stalled clients cleanly and let them catch up via `?since=<seq>` when their network recovers.
5. **Single-Leader Simulator Lock**:
   - At multi-instance scale, only one leader should auto-simulate `demo` balls (via `ENABLE_SIMULATOR=true` or a Redis `SET NX PX` lease lock) while PostgreSQL row locks (`FOR UPDATE`) protect sequence integrity.

---

## 8. Data Model (`SqliteMatchStore` / `PostgresMatchStore`)

Both SQLite (`node:sqlite` WAL mode) and PostgreSQL (`pg`) share an identical relational schema through the `MatchStore` interface:

| Table | Primary Key | Key Columns & Purpose | Integrity Constraints & Indexes |
|---|---|---|---|
| `users` | `id` | `email`, `name`, `password_hash` (`scrypt`), `role` (`fan` \| `admin`), `auth_provider` (`local` \| `google`), `google_id`, `avatar_url`, `created_at` | `UNIQUE(email)`, partial unique index `idx_users_google_id(google_id)`, `CHECK(role IN ('fan','admin'))` |
| `matches` | `id` | `title`, `team_a`, `team_b`, `team_a_short`, `team_b_short`, `venue`, `overs_limit`, `status`, `current_cycle`, `current_innings`, `last_seq`, `batting_team`, `bowling_team`, `innings1_team`, `innings2_team`, `auto_simulate`, `loop_forever`, `winner`, `result_text`, `external_score_json`, `custom_rosters_json`, `updated_at` | Row-locked (`BEGIN IMMEDIATE` / `SELECT ... FOR UPDATE`) on every delivery to guard `last_seq` and cycle state |
| `balls` | `id` | `match_id`, `cycle`, `seq`, `innings`, `over`, `ball_in_over`, `is_legal`, `runs_off_bat`, `extras`, `total_runs`, `extra_type`, `is_wicket`, `wicket_type`, `dismissed_batter`, `batter`, `non_striker`, `bowler`, `shot`, `commentary`, `team_runs`, `team_wickets`, `legal_balls_innings`, `overs_display`, `run_rate`, `created_at` | `UNIQUE(match_id, seq)`, `idx_balls_match_seq(match_id, seq)`, `idx_balls_match_cycle(match_id, cycle, innings, over)` |
| `predictions` | `id` | `match_id`, `cycle`, `user_id`, `user_name`, `innings`, `over`, `bucket`, `status` (`pending` \| `scored`), `actual_runs`, `actual_bucket`, `points_awarded`, `created_at`, `scored_at` | `UNIQUE(match_id, cycle, user_id, innings, over)`, `CHECK(bucket IN ('0-5','6-10','11+'))`, `idx_predictions_match(match_id, cycle, innings, over)` |
| `chat_messages` | `id` | `match_id`, `user_id`, `user_name`, `text`, `created_at` | `idx_chat_match_time(match_id, created_at)`, auto-pruned to latest `500` rows per match |
| `innings_summaries` | `id` | `match_id`, `cycle`, `innings`, `summary_text`, `highlights_json`, `created_at` | `UNIQUE(match_id, cycle, innings)` |

---

## 9. Key Engineering Trade-Offs

| Decision | Chosen Approach | Alternative Considered | Why / Trade-Off |
|---|---|---|---|
| **Dual Storage Layer** | Shared `MatchStore` with SQLite WAL (local/tests) and PostgreSQL (`pg`) | Postgres-only everywhere | SQLite runs tests and local dev with zero setup (`:memory:` / file), while Postgres enables shared multi-instance state in Docker and Render + Neon. |
| **Pub/Sub & Rate Limiting** | `LocalPubSubBus` / `MemoryRateLimiter` fallback + Redis (`ioredis` + Lua) when `REDIS_URL` is set | Always require Redis | Eliminates external infra dependencies in single-node/free-tier deployments while preserving atomic multi-instance fan-out and sliding-window limits when scaled horizontally. |
| **AI Commentary Timing** | Two-phase: broadcast ball immediately, enrich commentary asynchronously | Wait for LLM before publishing ball | Keeps `< 1s` WS fan-out SLA even if the LLM takes `2s` or rate-limits; trades a brief moment before rich commentary replaces/populates text. |
| **AI Stat Grounding** | Deterministic `MatchFactSheet` + out-of-scope rules + post-LLM numeric token check | Send raw ball arrays directly to LLM | Eliminates LLM arithmetic errors and hallucinated stats (`hasOnlyGroundedNumbers`), trading open-ended creative prose on unrecorded topics for strict factual safety. |
| **Looping `demo` Sequences** | Increment `current_cycle` while keeping `seq` monotonically increasing forever | Reset `seq = 1` per match loop | Prevents ambiguous `?since=<seq>` reconnect catch-up across loop boundaries at the cost of indexing balls by `(match_id, cycle)` for scorecard resets. |
| **Slow Consumer Protection** | Disconnect WS clients whose `ws.bufferedAmount > 2 MiB` (`1008`) | Buffer indefinitely per socket | Prevents one stalled 2G/3G client from causing server OOM; client catches up gap-free via `?since=<seq>`. |
| **External Live Feed Sync** | Poll CricketData.org `currentMatches` only when viewers are connected + emit `match_update` when matches finish | Background cron polling 24/7 | Fits safely inside CricketData.org's 100 req/day free quota while still transitioning completed live matches cleanly instead of freezing on the last ball. |
