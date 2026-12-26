# Architecture — Krikbuzz Live

Krikbuzz Live is a **single monolithic real-time web application** designed for sub-second cricket ball fan-out, lossless reconnect replay, over predictions, moderated fan chat, and strictly grounded AI commentary/Q&A.

## 1. System Diagram

```mermaid
flowchart LR
    subgraph Clients["Clients (Browser / PWA)"]
        F1["Editorial Showcase (/)<br/>React 19 + Vite + GSAP"]
        F2["Live Match Console (/classic/)<br/>Vanilla JS + PWA Offline"]
    end

    subgraph App["Node.js 22 Monolith (server/index.js)"]
        API["Express REST API<br/>/api/auth · /matches · /predictions · /chat · /ask · /simulate"]
        WS["WebSocket Hub<br/>/ws?matchId=<id>&since=<seq>"]
        SIM["Ball Simulator<br/>2.5s loop (match id: demo)"]
        SVC["Match Service<br/>(scoreboard & scoring)"]
        RL["Sliding-Window Limiter<br/>5 msgs / 10s"]
        AI["AI Service (async)<br/>Commentary · Q&A Guard · Moderation"]
        PS["Pub/Sub Adapter<br/>(Memory or Redis)"]
    end

    DB[("SQLite (WAL mode)<br/>users · matches · balls<br/>predictions · chat · summaries")]
    REDIS[("Redis Pub/Sub<br/>(Optional G1 multi-instance)")]
    LLM["External LLM<br/>Gemini / Groq / OpenRouter<br/>(deterministic fallback)"]

    F1 & F2 <-->|"HTTPS / Bearer JWT"| API
    F1 & F2 <-->|"WSS JSON stream"| WS
    SIM --> SVC
    API --> SVC
    API --> RL
    API --> AI
    SVC --> DB
    SVC --> PS
    SVC -.->|"fire-and-forget"| AI
    AI -.-> LLM
    PS <--> REDIS
    PS --> WS
```

## 2. Reconnect Replay Flow (Lossless Delivery Order)

Every delivery is persisted with a **monotonically increasing `seq`** per match that never resets across `demo` cycle rollovers.

```mermaid
sequenceDiagram
    participant C as Fan Client
    participant WS as WebSocket Hub (/ws)
    participant DB as SQLite (balls)

    C->>WS: Connect /ws?matchId=demo&since=42
    Note over WS: Mark client replaying = true<br/>Buffer incoming live broadcasts
    WS->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
    DB-->>WS: Balls 43, 44, 45
    WS-->>C: { type: "ball", seq: 43 }
    WS-->>C: { type: "ball", seq: 44 }
    WS-->>C: { type: "ball", seq: 45 }
    WS-->>C: { type: "sync", latestSeq, replayedCount: 3, scoreboard, leaderboard }
    Note over WS: Set replaying = false<br/>Flush buffer skipping seq <= lastSentSeq
    WS-->>C: Live ball { type: "ball", seq: 46 }
```

## 3. Data Model (SQLite — `server/db.js`, WAL mode)

| Table | Primary Key | Key Columns | Constraints / Indexes |
| --- | --- | --- | --- |
| `users` | `id` (TEXT) | `email`, `name`, `password_hash` (scrypt), `role` (`fan` \| `admin`), `created_at` | `email UNIQUE`, `CHECK (role IN ('fan','admin'))` |
| `matches` | `id` (TEXT) | `title`, `series`, `venue`, `format`, `overs_per_innings`, `team_a_json`, `team_b_json`, `status`, `current_cycle`, `next_seq`, `simulator_paused` | Seeded with always-live `demo` match |
| `balls` | `id` (INT AI) | `match_id`, `seq`, `cycle`, `innings`, `over_num`, `ball_in_over`, `legal_ball`, `runs`, `batsman_runs`, `extra_runs`, `extra_type`, `wicket`, `wicket_type`, `dismissed_player`, `batter`, `non_striker`, `bowler`, `commentary`, `timestamp` | `UNIQUE(match_id, seq)`, indexes `(match_id, seq)` and `(match_id, cycle, seq)` |
| `predictions` | `id` (TEXT) | `match_id`, `cycle`, `user_id`, `user_name`, `innings`, `over_num`, `bucket` (`0-5` \| `6-10` \| `11+`), `actual_runs`, `actual_bucket`, `points_awarded`, `scored` | `UNIQUE(match_id, cycle, user_id, innings, over_num)`, `CHECK (bucket IN ('0-5','6-10','11+'))` |
| `chat_messages` | `id` (TEXT) | `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at` | Index `(match_id, created_at)` |
| `innings_summaries` | `id` (TEXT) | `match_id`, `cycle`, `innings`, `batting_team`, `summary`, `highlights_json`, `created_at` | `UNIQUE(match_id, cycle, innings)` |

### Scoring & Grounding Rules
- **Overs**: Only legal deliveries (`extra_type` not in `wide`, `noball`) increment `legal_balls` / overs display (`completed.rem`).
- **Predictions**: Locked (`HTTP 409`) as soon as the first ball of `(innings, over)` is bowled; unique per fan per over (`HTTP 409`). Scored automatically on over end: **10 pts** exact bucket, **3 pts** adjacent bucket, **0 pts** otherwise.
- **Chat**: Sliding-window limiter (**5 msgs / 10s → HTTP 429** with `Retry-After`) + multi-layer moderation (**HTTP 422** on abusive text, including leetspeak checks).
- **Grounded AI**:
  - *Ball commentary* runs asynchronously after ball broadcast so latency never impacts live fan-out.
  - *Ask the Match* builds a closed-world JSON snapshot from stored balls (`buildMatchFactsSnapshot`), immediately refuses out-of-scope questions (weather, attendance, future outcomes, career stats), and passes LLM output through `verifyGroundedNumbers` — rejecting any number not present in the DB snapshot.

## 4. Key Trade-Offs

| Decision | Benefit | Trade-Off / Mitigation |
| --- | --- | --- |
| **Monolith + SQLite (WAL)** | Zero external setup, atomic `seq` increments, single-digit ms local latency, 1-container deploy (`Dockerfile`). | Single-writer bottleneck & ephemeral disk on free PaaS hosts → migrate to PostgreSQL + Redis for multi-instance production. |
| **Pre-serialized WebSocket fan-out** | Broadcast JSON is serialized once per event instead of once per socket (50+ clients well under 1s SLA). | Single Node process hits socket/RAM ceiling around ~10k–30k open sockets → scale horizontally behind L7 LB with Redis Pub/Sub (`server/pubsub.js`). |
| **Async AI commentary + numeric guard** | Zero impact on live score delivery and zero hallucinated stats. | Slight delay (few hundred ms to a few seconds) before commentary line patches onto a ball row. |
| **In-memory sliding-window rate limiter** | Sub-millisecond checks with zero DB round-trips. | Resets on restart and isn't shared across pods → replace with Redis `ZSET`/Lua token bucket when scaling out. |
| **Optional Vercel + Render split** | Fast global CDN edge delivery for `/` and `/classic/` while Render runs persistent WS + simulator. | Free Render tier sleeps after ~15 min inactivity (30–50s wake-up) and cross-origin `VITE_API_URL` is required. |
| **No-API-key deterministic fallback** | App and tests pass 100% deterministically without paid LLM keys or quotas. | Less varied phrasing than Gemini/Groq/OpenRouter when keys are omitted. |

## 5. What Breaks First at 100,000 Fans

1. **Single-process SQLite writes & Node event loop** — move persistent storage to PostgreSQL (with read replicas & pooling) and serve hot scoreboards/ball tails from Redis.
2. **Open WebSocket count on one node** — run stateless WS gateway pods behind an L4/L7 load balancer, coordinated via Redis Pub/Sub or Redis Streams/Kafka.
3. **Reconnect thundering herd** — jittered exponential backoff is already on the client; add paginated HTTP replay endpoints cached at the CDN edge.
4. **In-memory rate limiting** — move `server/ratelimit.js` state to Redis so the 5/10s cap holds accurately across all pods.
