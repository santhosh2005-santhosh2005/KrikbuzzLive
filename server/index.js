'use strict';

const fs = require('node:fs');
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

  // Serve primary editorial frontend (frontend/dist) if built, else fallback to legacy public/
  const legacyPublicDir = path.resolve(__dirname, '..', 'public');
  const frontendDistDir = path.resolve(__dirname, '..', 'frontend', 'dist');
  const hasFrontendDist = fs.existsSync(path.join(frontendDistDir, 'index.html'));
  const primaryDir = hasFrontendDist ? frontendDistDir : legacyPublicDir;

  // Classic compact match-centre dashboard preserved at /classic/
  app.use('/classic', (req, res, next) => {
    if (req.originalUrl === '/classic') {
      return res.redirect(301, '/classic/');
    }
    if (req.path === '/' || req.path.endsWith('.html') || req.path.endsWith('.css') || req.path.endsWith('.js')) {
      res.set('Cache-Control', 'no-store');
    }
    return next();
  }, express.static(legacyPublicDir, { extensions: ['html'] }));

  // Keep PWA service worker reachable at root (always fresh so old caches purge immediately)
  app.get('/sw.js', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.sendFile(path.join(legacyPublicDir, 'sw.js'));
  });

  // Primary static frontend
  app.use(express.static(primaryDir, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.set('Cache-Control', 'no-store');
      }
    },
  }));

  // SPA fallback for client routes
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API route not found' });
    }
    if (req.path.startsWith('/classic/')) {
      return res.sendFile(path.join(legacyPublicDir, 'index.html'));
    }
    return res.sendFile(path.join(primaryDir, 'index.html'));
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
