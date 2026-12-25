'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Minimal zero-dependency .env loader (does not overwrite existing process.env)
function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function intEnv(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function boolEnv(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return v.toLowerCase() === 'true' || v === '1';
}

const config = {
  port: intEnv('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  instanceId: process.env.INSTANCE_ID || `node-${process.pid}`,

  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production',
  jwtExpiresInSec: intEnv('JWT_EXPIRES_IN_SEC', 60 * 60 * 24 * 7), // 7 days

  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@123',
  adminName: process.env.ADMIN_NAME || 'Match Admin',

  dbPath: process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'krikbuzz.db'),

  simulatorEnabled: boolEnv('SIMULATOR_ENABLED', true),
  simulatorIntervalMs: intEnv('SIMULATOR_INTERVAL_MS', 2500),
  demoOversPerInnings: intEnv('DEMO_OVERS_PER_INNINGS', 6),
  cyclePauseMs: intEnv('CYCLE_PAUSE_MS', 10000),

  redisUrl: process.env.REDIS_URL || '',

  // Chat rate limit: 5 messages per 10 seconds
  chatRateLimitMax: intEnv('CHAT_RATE_LIMIT_MAX', 5),
  chatRateLimitWindowMs: intEnv('CHAT_RATE_LIMIT_WINDOW_MS', 10000),

  // Optional LLM providers
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
  llmTimeoutMs: intEnv('LLM_TIMEOUT_MS', 4500),
};

module.exports = config;
