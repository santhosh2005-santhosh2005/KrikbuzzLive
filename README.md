# Krikbuzz Live

A real-time cricket match centre engineered for sub-second ball-by-ball fan-out, lossless reconnect replay, over predictions with live leaderboards, rate-limited & AI-moderated fan chat, and strictly grounded AI commentary/Q&A.

## Features Implemented

### Mandatory (M1–M7)
- **M1 · Auth & Roles**: Signup and login with `crypto.scrypt` salted password hashing + HMAC-SHA256 JWT Bearer auth. Server strictly enforces `fan` on signup and `admin` on `POST /api/matches/:id/simulate`.
- **M2 · Live Feed & Data Model**: Every delivery is stored atomically in SQLite (WAL mode) with a **monotonically increasing `seq`** (never resets across `demo` match cycles). Scoreboard calculates runs, wickets, overs (legal balls only), run rate, target, RRR, batting/bowling cards, extras, and fall of wickets.
- **M3 · Realtime & Replay**: Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` with pre-serialized fan-out (50 concurrent clients receive balls in single-digit ms locally). Reconnecting clients buffer live events during DB replay, guaranteeing **every missed ball arrives in strict ascending `seq` order before live ones** with zero duplicates.
- **M4 · Predictions & Leaderboard**: Predict `0-5`, `6-10`, or `11+` runs for any upcoming over. Locked once the first ball of that over is bowled (`409 Conflict`), unique per fan per over (`409 Conflict`), auto-scored when the over completes (**10** exact, **3** adjacent, **0** otherwise), pushing live leaderboard updates over WebSocket.
- **M5 · Fan Chat**: Real-time chat per match with a sliding-window rate limit (**5 messages / 10 seconds → HTTP 429** with `Retry-After`) and multi-layer AI moderation (**HTTP 422** on abusive/harassing language).
- **M6 · Grounded AI**:
  - **(a) Ball Commentary**: Non-blocking, fire-and-forget 1-line commentary generated strictly from ball data (never blocks the live feed!).
  - **(b) Ask the Match**: Strictly grounded in stored DB ball facts with a **numeric verification guard** that rejects any ungrounded LLM numbers and explicitly refuses unanswerable questions (weather, tomorrow's match, attendance, career stats, etc.).
- **M7 · Product Quality**: Unified light/dark editorial frontend (`frontend/` — React 19 + Vite + GSAP) at `/` that redirects straight into the redesigned 3-column live Match Console (`/classic/`) after login/signup, sharing `krikbuzz_token`, `krikbuzz_user`, and `krikbuzz_theme`. Responsive mobile-first layout, `tabular-nums`, keyboard navigation, skip link, ARIA live regions, loading skeletons, empty states, and clear error feedback.

### Feature Status Matrix

| ID | Feature | Status |
| --- | --- | --- |
| M1 | Auth & Roles (`scrypt` + JWT, `fan`/`admin` enforced server-side) | ✅ Complete |
| M2 | Live Feed & Data Model (monotonic `seq`, legal-ball overs, full cards) | ✅ Complete |
| M3 | Realtime WebSockets (<1s fan-out + lossless reconnect replay) | ✅ Complete |
| M4 | Over Predictions (locking, uniqueness, 10/3/0 scoring, leaderboard) | ✅ Complete |
| M5 | Fan Chat (realtime, 5/10s rate limit `429`, AI moderation `422`) | ✅ Complete |
| M6 | Grounded AI (async ball commentary + verified Q&A with refusals) | ✅ Complete |
| M7 | Product Quality (editorial `/` + `/classic/` console, light/dark theme, a11y) | ✅ Complete |
| G1 | Redis Pub/Sub Multi-Instance Scaling (`docker-compose.yml` + `nginx.conf`) | ✅ Complete |
| G2 | AI Innings Summary (3 highlights on innings end) | ✅ Complete |
| Bonus | PWA Offline Scorecard, Wicket Push Alerts, Voice "Ask the Match" | ✅ Complete |

### Good to Have (G1–G2)
- **G1 · Multi-Instance Redis Pub/Sub**: Pluggable Pub/Sub (`server/pubsub.js`) switches automatically to Redis when `REDIS_URL` is configured (with `docker-compose.yml` + `nginx.conf` running `redis`, `app1`, `app2`, and a WebSocket-aware load balancer).
- **G2 · AI Innings Summary**: Automatically generates and broadcasts a summary with **3 highlights** when each innings ends.

### Bonus Features
- **PWA Offline Scorecard**: Installable manifest + Service Worker (`public/sw.js`) + cached scoreboard snapshot so fans see the last scorecard offline with an offline status banner.
- **Wicket Push Notifications**: Notification API bell toggle + Service Worker notification alert + animated in-app wicket flash banner.
- **Voice "Ask the Match"**: Microphone button powered by the Web Speech API (`en-IN`).

## Quick Start

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.
- The `demo` match simulator starts automatically (1 ball every 2.5 seconds, looping forever across cycles while keeping `seq` strictly increasing).
- Default admin credentials (for testing simulator controls):
  - Email: `admin@krikbuzz.live`
  - Password: `Admin@123` *(override via `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`)*

Optional LLM & Redis configuration: copy `.env.example` to `.env` and add `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, and/or `REDIS_URL`. Everything works accurately out of the box even with zero API keys!

## Running with 2 Instances + Redis (G1)

```bash
docker compose up --build
```

Traffic is load-balanced by Nginx across `app1` and `app2` with Redis Pub/Sub syncing every WebSocket broadcast between both instances.

## Tests

```bash
# Unit + Contract integration tests
npm test

# 50-client concurrent WebSocket fan-out latency test (<1s SLA)
npm run test:load
```

## API Contract

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok", ... }` |
| `POST` | `/api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (always `fan`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | Current user profile |
| `GET` | `/api/matches` | Public | List matches with live score summaries |
| `GET` | `/api/matches/:id` | Public | Match details + full computed scoreboard |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` strictly after `seq`, ordered asc |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed `ball` msgs in order, then streams live |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer | Current user's predictions in the active cycle |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked fan prediction leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Recent chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }` (5/10s → `429`, abuse → `422`) |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, refused }` |
| `POST` | `/api/matches/:id/simulate` | Admin | Trigger next/custom ball(s) or pause/resume simulator |

## Walkthrough Notes

1. **How a reconnecting fan gets missed balls**:
   The client persists its highest seen `seq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. In `server/ws.js`, the socket is immediately marked `replaying = true` so any incoming live broadcasts are buffered instead of interleaved. The server queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`, sends every missed ball in strict ascending order, sends a `sync` snapshot, then flushes buffered live messages while skipping any `seq <= lastSentSeq`. Because `seq` never resets even when the `demo` match loops to a new cycle, replay stays exact forever.
2. **How we stop the AI from inventing stats**:
   "Ask the Match" constructs a closed-world JSON facts snapshot straight from stored DB deliveries (`buildMatchFactsSnapshot`). Out-of-scope queries (weather, future winners, attendance, career stats) are refused immediately. When an LLM is configured, a post-generation **numeric verification guard** (`verifyGroundedNumbers`) extracts every number from the LLM response and checks it exists in the facts snapshot—if an ungrounded number appears, it is rejected and replaced with the verified deterministic DB answer.
3. **What breaks first at 100,000 fans**:
   - **Single-process SQLite & Node event loop**: concurrent writes from chat/predictions and JSON serialization pressure would saturate a single node. Move persistent storage to **PostgreSQL** (with read replicas & connection pooling) and keep hot ball logs/snapshots in **Redis**.
   - **WebSocket connection limits & fan-out**: a single Node instance handles ~10k–30k open sockets cleanly depending on OS file descriptor limits (`ulimit -n`). Horizontally scale WS gateway pods behind an L4/L7 load balancer, fan out via **Redis Pub/Sub** (already wired in `server/pubsub.js`) or **Redis Streams / Kafka**, pre-serialize payloads once per shard, and push static/edge-cacheable snapshots through a CDN.
   - **Burst reconnect thundering herd**: add jittered exponential backoff on the client (already implemented), cap replay page size, and serve large catch-up replays from cached HTTP range responses.
   - **Rate-limiting state**: move the in-memory sliding window limiter (`server/ratelimit.js`) to Redis (`ZSET` / Lua token bucket) so limits hold accurately across all gateway instances.

## Deployment

- **All-in-One Docker (Render / Railway / self-host)**: Uses the root `Dockerfile` (multi-stage build compiles `frontend/dist` and serves both `/` and `/classic/` plus API + `/ws` from one container). A ready-to-use Render Blueprint is included in `render.yaml`.
- **Split (Vercel Frontend + Render Backend)**: `vercel.json` + `scripts/build-vercel.js` deploy both `/` and `/classic/` to Vercel. Set `VITE_API_URL` in Vercel to your Render backend URL so both REST and WebSockets (`wss://...`) connect across both pages.

## AI Usage Log

| Area | Tool / Model | How Used & Verified |
| --- | --- | --- |
| Frontend editorial redesign (`frontend/` & `public/`) | Antigravity AI coding assistant | Designed and implemented the Danilo De Marco-inspired light/dark editorial showcase (`/`) and matching `/classic/` console, GSAP scroll parallax, auth redirect flow, and bespoke cricket bat & ball studio visuals (`frontend/public/assets/`). Verified with Vite builds and headless Chrome screenshots. |
| Backend integration, deployment & docs | Antigravity AI coding assistant | Added merged static/SPA routing (`server/index.js`), dynamic `$PORT` healthcheck (`Dockerfile`), `render.yaml`, `vercel.json`, `scripts/build-vercel.js`, `ARCHITECTURE.md`, and null-safety guards for static hosting. Verified with `npm test` (16/16 passing) and live endpoint checks. |
| Runtime AI features (in-app) | Gemini (`gemini-2.0-flash`, optional Groq/OpenRouter) with deterministic fallback | Non-blocking 1-line ball commentary, innings summaries, chat moderation (`HTTP 422`), and grounded Q&A protected by `verifyGroundedNumbers`. |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, SQLite schema, trade-offs, and scaling notes.
