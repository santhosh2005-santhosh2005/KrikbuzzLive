# Krikbuzz Live

A real-time cricket match centre engineered for sub-second ball-by-ball fan-out, lossless reconnect replay, over predictions with live leaderboards, rate-limited & AI-moderated fan chat, and strictly grounded AI commentary/Q&A.

## Features Implemented

### Core Features (M1–M7)
- **M1 · Auth & Roles**: Signup and login with `crypto.scrypt` salted password hashing + HMAC-SHA256 JWT Bearer auth. Server enforces `fan` on signup and `admin` on `POST /api/matches/:id/simulate`.
- **M2 · Live Feed & Data Model**: Every delivery is stored atomically in SQLite (WAL mode) with a **monotonically increasing `seq`** (never resets across `demo` match cycles). Scoreboard calculates runs, wickets, overs (legal balls only), run rate, target, RRR, batting/bowling cards, extras, and fall of wickets.
- **M3 · Realtime & Replay**: Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` with pre-serialized fan-out (50 concurrent clients receive balls in single-digit ms locally). Reconnecting clients buffer live events during DB replay, ensuring missed balls arrive in strict ascending `seq` order before live ones without duplicates.
- **M4 · Predictions & Leaderboard**: Predict `0-5`, `6-10`, or `11+` runs for any upcoming over. Locked once the first ball of that over is bowled (`409 Conflict`), unique per fan per over (`409 Conflict`), auto-scored when the over completes (**10** exact, **3** adjacent, **0** otherwise), pushing live leaderboard updates over WebSocket.
- **M5 · Fan Chat**: Real-time chat per match with a sliding-window rate limit (**5 messages / 10 seconds → HTTP 429** with `Retry-After`) and multi-layer AI moderation (**HTTP 422** on abusive/harassing language).
- **M6 · Grounded AI**:
  - **(a) Ball Commentary**: Non-blocking, fire-and-forget 1-line commentary generated strictly from ball data (never blocks the live feed).
  - **(b) Ask the Match**: Grounded in stored DB ball facts with a **numeric verification guard** that rejects ungrounded LLM numbers and explicitly refuses unanswerable questions (weather, tomorrow's match, attendance, career stats, etc.).
- **M7 · Product Quality**: Unified light/dark editorial frontend (`frontend/` — React 19 + Vite + GSAP) at `/` that redirects straight into the 3-column live Match Console (`/classic/`) after login/signup, sharing `krikbuzz_token`, `krikbuzz_user`, and `krikbuzz_theme`. Responsive mobile-first layout, `tabular-nums`, keyboard navigation, skip link, ARIA live regions, loading skeletons, empty states, and clear error feedback.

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

### Additional Features (G1–G2)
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
