'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createApp } = require('../server/index');

let instance;
let baseUrl;
let wsUrl;
let fanToken;
let fan2Token;
let adminToken;

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

function collectWsBalls(url, count, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const balls = [];
    const others = [];
    const timer = setTimeout(() => {
      ws.close();
      resolve({ balls, others, timedOut: true });
    }, timeoutMs);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        balls.push(msg);
        if (balls.length >= count) {
          clearTimeout(timer);
          ws.close();
          resolve({ balls, others, timedOut: false });
        }
      } else {
        others.push(msg);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('Krikbuzz Live API & WebSocket Contract Tests', () => {
  before(async () => {
    instance = await createApp({
      port: 0,
      dbPath: ':memory:',
      simulatorEnabled: false,
      redisUrl: '',
      demoOversPerInnings: 2,
      adminEmail: 'admin@krikbuzz.live',
      adminPassword: 'TestAdminPassword123',
      geminiApiKey: '',
      groqApiKey: '',
      openrouterApiKey: '',
    });
    const { port } = await instance.start();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  after(async () => {
    await instance.stop();
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await req('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });

  it('Auth: signup enforces fan role, rejects duplicate, and login works', async () => {
    const s1 = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123', name: 'Fan One', role: 'admin' },
    });
    assert.equal(s1.status, 201);
    assert.ok(s1.data.token);
    assert.equal(s1.data.user.role, 'fan', 'Server MUST ignore client-supplied admin role');
    fanToken = s1.data.token;

    const dup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123', name: 'Fan Dup' },
    });
    assert.equal(dup.status, 409);

    const s2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan2@test.com', password: 'password123', name: 'Fan Two' },
    });
    assert.equal(s2.status, 201);
    fan2Token = s2.data.token;

    const badLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'wrong' },
    });
    assert.equal(badLogin.status, 401);

    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'TestAdminPassword123' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;
  });

  it('POST /api/matches/demo/simulate is strictly admin-only', async () => {
    const unauth = await req('/api/matches/demo/simulate', { method: 'POST', body: {} });
    assert.equal(unauth.status, 401);

    const asFan = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: {},
    });
    assert.equal(asFan.status, 403);
  });

  it('Predictions: open before over starts, duplicate=409, locked=409, scored after over ends', async () => {
    // Predict Innings 1 Over 1 before any ball is bowled:
    // Fan 1 predicts 11+ (we'll bowl 12 runs -> exact 10 pts!)
    const p1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    assert.equal(p1.status, 201);

    // Duplicate prediction rejected
    const pDup = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(pDup.status, 409);

    // Fan 2 predicts 6-10 (adjacent to 11+ -> 3 pts!)
    const p2 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(p2.status, 201);

    // Invalid bucket rejected
    const bad = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '99+' },
    });
    assert.equal(bad.status, 400);

    // Bowl 6 legal balls totaling 12 runs (six 2s)
    for (let i = 0; i < 6; i++) {
      const sim = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: 2 },
      });
      assert.equal(sim.status, 200);
      if (i === 0) {
        // Now over 1 has started -> predictions for over 1 MUST be locked!
        const locked = await req('/api/matches/demo/predictions', {
          method: 'POST',
          token: fanToken,
          body: { innings: 1, over: 1, bucket: '0-5' },
        });
        assert.equal(locked.status, 409);
      }
    }

    // Check leaderboard scoring: Fan One = 10 pts, Fan Two = 3 pts
    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].name, 'Fan One');
    assert.equal(lb.data.leaderboard[0].points, 10);
    assert.equal(lb.data.leaderboard[1].name, 'Fan Two');
    assert.equal(lb.data.leaderboard[1].points, 3);
  });

  it('REST replay GET /api/matches/demo/balls?since=<seq> returns strictly missed balls', async () => {
    const res = await req('/api/matches/demo/balls?since=3');
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.data.balls.map((b) => b.seq),
      [4, 5, 6]
    );
  });

  it('WebSocket /ws?matchId=demo&since=<seq> replays missed balls in order before live ones', async () => {
    const wsPromise = collectWsBalls(`${wsUrl}?matchId=demo&since=2`, 5, 3000);
    // Give WS a moment to open & replay 3..6, then trigger live ball #7
    await new Promise((r) => setTimeout(r, 80));
    await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs: 4 },
    });

    const { balls } = await wsPromise;
    assert.deepEqual(
      balls.map((b) => b.seq),
      [3, 4, 5, 6, 7]
    );
  });

  it('Fan chat enforces AI moderation (HTTP 422) and rate limit (5 msgs / 10s -> HTTP 429)', async () => {
    // Abusive message -> 422
    const abused = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are a total idiot loser' },
    });
    assert.equal(abused.status, 422);
    assert.equal(abused.data.moderated, true);

    // 5 valid messages pass (note: abusive attempt counted against window or let's use fan2 for clean count)
    for (let i = 1; i <= 5; i++) {
      const ok = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fan2Token,
        body: { text: `Great shot #${i}!` },
      });
      assert.equal(ok.status, 201);
    }
    const limited = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fan2Token,
      body: { text: 'Message 6 should be rate limited' },
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));
  });

  it('Ask the Match returns grounded DB stats and refuses unanswerable questions', async () => {
    const scoreAsk = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the current score?' },
    });
    assert.equal(scoreAsk.status, 200);
    assert.equal(scoreAsk.data.grounded, true);
    assert.equal(scoreAsk.data.refused, false);
    assert.match(scoreAsk.data.answer, /16\/0/); // six 2s + one 4 = 16/0!

    const weatherAsk = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What will the weather and crowd attendance be tomorrow?' },
    });
    assert.equal(weatherAsk.status, 200);
    assert.equal(weatherAsk.data.refused, true);
  });

  it('Generates AI innings summary (G2) with 3 highlights when innings ends and keeps seq increasing on cycle rollover', async () => {
    // Finish innings 1 (5 balls left in over 2)
    for (let i = 0; i < 5; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: 1 },
      });
    }
    // Wait briefly for fire-and-forget G2 summary
    await new Promise((r) => setTimeout(r, 120));
    const afterInn1 = await req('/api/matches/demo');
    assert.equal(afterInn1.data.scoreboard.innings, 2);
    assert.equal(afterInn1.data.scoreboard.inningsSummaries.length, 1);
    assert.equal(afterInn1.data.scoreboard.inningsSummaries[0].highlights.length, 3);

    const seqBeforeRoll = afterInn1.data.scoreboard.latestSeq;
    // Finish innings 2 quickly by chasing down target (22 runs needed -> bowl four 6s)
    for (let i = 0; i < 4; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: 6 },
      });
    }
    // Next ball rolls into cycle 2 while keeping seq strictly increasing!
    const rolled = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs: 1 },
    });
    assert.equal(rolled.data.scoreboard.cycle, 2);
    assert.ok(rolled.data.ball.seq > seqBeforeRoll + 4);
  });
});
