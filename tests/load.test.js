'use strict';

const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createApp } = require('../server/index');

const CLIENT_COUNT = 50;
const SLA_MS = 1000;

async function main() {
  const instance = await createApp({
    port: 0,
    dbPath: ':memory:',
    simulatorEnabled: false,
    redisUrl: '',
    adminEmail: 'admin@krikbuzz.live',
    adminPassword: 'LoadTestPassword123',
    geminiApiKey: '',
    groqApiKey: '',
    openrouterApiKey: '',
  });
  const { port } = await instance.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  try {
    // Login as admin to trigger balls
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'LoadTestPassword123' }),
    });
    const { token } = await loginRes.json();

    // Connect 50 concurrent WebSocket clients
    const clients = [];
    const latencies = [];
    let targetSeq = null;
    let sendTimestamp = 0;

    await new Promise((resolve, reject) => {
      let opened = 0;
      for (let i = 0; i < CLIENT_COUNT; i++) {
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => {
          opened += 1;
          if (opened === CLIENT_COUNT) resolve();
        });
        ws.on('error', reject);
        clients.push(ws);
      }
    });

    // Wait briefly for initial sync frames to settle
    await new Promise((r) => setTimeout(r, 100));

    // Attach delivery timing listeners
    const allReceived = new Promise((resolve, reject) => {
      let received = 0;
      const timer = setTimeout(() => {
        reject(new Error(`Only ${received}/${CLIENT_COUNT} clients received ball within ${SLA_MS}ms`));
      }, SLA_MS + 1000);

      for (const ws of clients) {
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball' && (targetSeq === null || msg.seq === targetSeq)) {
            const elapsed = performance.now() - sendTimestamp;
            latencies.push(elapsed);
            received += 1;
            if (received === CLIENT_COUNT) {
              clearTimeout(timer);
              resolve();
            }
          }
        });
      }
    });

    sendTimestamp = performance.now();
    const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ runs: 6 }),
    });
    const simData = await simRes.json();
    targetSeq = simData.ball.seq;

    await allReceived;

    latencies.sort((a, b) => a - b);
    const min = latencies[0].toFixed(2);
    const avg = (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2);
    const p95 = latencies[Math.floor(latencies.length * 0.95)].toFixed(2);
    const max = latencies[latencies.length - 1].toFixed(2);

    console.log(
      `[load-test] ${CLIENT_COUNT}/${CLIENT_COUNT} clients received seq=#${targetSeq} | min=${min}ms avg=${avg}ms p95=${p95}ms max=${max}ms (SLA < ${SLA_MS}ms)`
    );
    assert.ok(latencies[latencies.length - 1] < SLA_MS, `Max latency ${max}ms exceeded SLA ${SLA_MS}ms`);

    for (const ws of clients) ws.close();
  } finally {
    await instance.stop();
  }
}

main().catch((err) => {
  console.error('[load-test] FAILED:', err);
  process.exit(1);
});
