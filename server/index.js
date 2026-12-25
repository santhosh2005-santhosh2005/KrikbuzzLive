'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const cors = require('cors');

const config = require('./config');
const { createDb } = require('./db');
const { createPubSub } = require('./pubsub');
const { createWsHub } = require('./ws');
const { createMatchService } = require('./matchService');
const { createSimulator } = require('./simulator');
const { createRouter } = require('./routes');
const ai = require('./ai');

async function createApp(overrides = {}) {
  const cfg = { ...config, ...overrides };
  ai.setAiConfig({
    geminiApiKey: cfg.geminiApiKey,
    geminiModel: cfg.geminiModel,
    groqApiKey: cfg.groqApiKey,
    groqModel: cfg.groqModel,
    openrouterApiKey: cfg.openrouterApiKey,
    openrouterModel: cfg.openrouterModel,
    llmTimeoutMs: cfg.llmTimeoutMs,
  });

  const db = createDb(cfg.dbPath, {
    adminEmail: cfg.adminEmail,
    adminPassword: cfg.adminPassword,
    adminName: cfg.adminName,
    demoOversPerInnings: cfg.demoOversPerInnings,
  });

  const pubsub = await createPubSub({
    redisUrl: cfg.redisUrl,
    instanceId: cfg.instanceId,
  });

  const matchService = createMatchService({ db, pubsub });
  const simulator = createSimulator({
    db,
    matchService,
    intervalMs: cfg.simulatorIntervalMs,
    cyclePauseMs: cfg.cyclePauseMs,
  });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wsHub = createWsHub({ server, db, pubsub, matchService });

  app.use('/api', createRouter({ db, pubsub, matchService, simulator, wsHub }));

  // Serve static mobile-first PWA client
  const publicDir = path.resolve(__dirname, '..', 'public');
  app.use(express.static(publicDir, { extensions: ['html'] }));

  // SPA fallback for client routes
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API route not found' });
    }
    return res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[server] Unhandled error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
  });

  async function start() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cfg.port, cfg.host, resolve);
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : cfg.port;
    console.log(
      `[krikbuzz-live] Listening on http://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${port} (ws://.../ws, pubsub=${pubsub.mode}, instance=${cfg.instanceId})`
    );
    if (cfg.simulatorEnabled) {
      simulator.start();
    }
    return { port, server };
  }

  async function stop() {
    simulator.stop();
    wsHub.close();
    await new Promise((resolve) => server.close(() => resolve()));
    await pubsub.close();
    db.close();
  }

  return { app, server, db, pubsub, wsHub, matchService, simulator, start, stop };
}

if (require.main === module) {
  createApp()
    .then(async (instance) => {
      await instance.start();
      const shutdown = async (signal) => {
        console.log(`\n[krikbuzz-live] Received ${signal}, shutting down...`);
        await instance.stop();
        process.exit(0);
      };
      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((err) => {
      console.error('[krikbuzz-live] Failed to start:', err);
      process.exit(1);
    });
}

module.exports = { createApp };
