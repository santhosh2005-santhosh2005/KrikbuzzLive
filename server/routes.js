'use strict';

const express = require('express');
const config = require('./config');
const { signToken, createAuthMiddleware } = require('./auth');
const { verifyPassword } = require('./db');
const { PREDICTION_BUCKETS } = require('./cricket');
const { SlidingWindowRateLimiter } = require('./ratelimit');
const { channelForMatch } = require('./ws');
const ai = require('./ai');

function createRouter({ db, pubsub, matchService, simulator, wsHub }) {
  const router = express.Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(db);
  const chatLimiter = new SlidingWindowRateLimiter(
    config.chatRateLimitMax,
    config.chatRateLimitWindowMs
  );

  // --- Health ---
  router.get('/health', (_req, res) => {
    const provider = ai.getActiveProvider();
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      pubsubMode: pubsub.mode,
      aiProvider: provider ? provider.name : 'deterministic-grounded',
      ws: wsHub ? wsHub.getStats() : { totalClients: 0 },
      timestamp: new Date().toISOString(),
    });
  });

  // --- Auth (M1) ---
  router.post('/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters long.' });
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Server strictly enforces 'fan' role on public signup (never trust client role)
    const user = db.createUser({ email, name, password, role: 'fan' });
    const token = signToken({ sub: user.id, email: user.email, role: user.role, name: user.name });
    return res.status(201).json({ token, user });
  });

  router.post('/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const row = db.findUserByEmail(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      createdAt: row.created_at,
    };
    const token = signToken({ sub: user.id, email: user.email, role: user.role, name: user.name });
    return res.json({ token, user });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // --- Matches & Live Feed (M2) ---
  router.get('/matches', (_req, res) => {
    const matches = matchService.getMatchListWithScores();
    res.json({ matches });
  });

  router.get('/matches/:id', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });
    const scoreboard = matchService.getScoreboard(match.id);
    return res.json({ match, scoreboard });
  });

  router.get('/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });

    const sinceRaw = req.query.since;
    let sinceSeq = 0;
    if (sinceRaw !== undefined && sinceRaw !== '') {
      const parsed = Number.parseInt(String(sinceRaw), 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'Query param "since" must be a non-negative integer.' });
      }
      sinceSeq = parsed;
    }

    const limitRaw = req.query.limit;
    const limit = limitRaw
      ? Math.min(2000, Math.max(1, Number.parseInt(String(limitRaw), 10) || 500))
      : 500;

    const balls = db.getBallsSince(match.id, sinceSeq, limit);
    return res.json({ balls, matchId: match.id, since: sinceSeq });
  });

  // --- Predictions & Leaderboard (M4) ---
  router.post('/matches/:id/predictions', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });

    const { innings, over, bucket } = req.body || {};
    const inningsNum = Number.parseInt(String(innings), 10);
    const overNum = Number.parseInt(String(over), 10);

    if (![1, 2].includes(inningsNum)) {
      return res.status(400).json({ error: 'innings must be 1 or 2.' });
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > match.oversPerInnings) {
      return res
        .status(400)
        .json({ error: `over must be an integer between 1 and ${match.oversPerInnings}.` });
    }
    if (!PREDICTION_BUCKETS.includes(bucket)) {
      return res
        .status(400)
        .json({ error: `bucket must be one of: ${PREDICTION_BUCKETS.join(', ')}.` });
    }

    const scoreboard = matchService.getScoreboard(match.id);
    if (scoreboard.matchComplete) {
      return res.status(409).json({ error: 'Match cycle has completed. Wait for the next cycle to start.' });
    }

    const innCard = scoreboard.inningsCards[inningsNum - 1];
    if (innCard.complete) {
      return res.status(409).json({ error: `Innings ${inningsNum} has already ended.` });
    }

    // Lock check: once the first ball of (innings, over) is bowled, predictions are LOCKED!
    if (innCard.startedOvers.includes(overNum)) {
      return res.status(409).json({
        error: `Predictions for Innings ${inningsNum}, Over ${overNum} are locked because the over has already started.`,
        locked: true,
      });
    }

    try {
      const prediction = db.createPrediction({
        matchId: match.id,
        cycle: match.currentCycle,
        userId: req.user.id,
        userName: req.user.name,
        innings: inningsNum,
        over: overNum,
        bucket,
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (/UNIQUE constraint failed/i.test(err.message)) {
        return res.status(409).json({
          error: `You already submitted a prediction for Innings ${inningsNum}, Over ${overNum}.`,
          duplicate: true,
        });
      }
      throw err;
    }
  });

  router.get('/matches/:id/predictions/me', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });
    const predictions = db.getUserPredictions(match.id, match.currentCycle, req.user.id);
    return res.json({ predictions, cycle: match.currentCycle });
  });

  router.get('/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });
    const leaderboard = db.getLeaderboard(match.id, 50);
    return res.json({ leaderboard, matchId: match.id });
  });

  // --- Fan Chat (M5) ---
  router.get('/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });
    const messages = db.getRecentChat(match.id, 60);
    return res.json({ messages });
  });

  router.post('/matches/:id/chat', requireAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }
    if (text.length > 280) {
      return res.status(400).json({ error: 'Message must be 280 characters or fewer.' });
    }

    // Sliding-window rate limit: 5 messages per 10 seconds
    const limitKey = `${req.user.id}:${match.id}`;
    const rate = chatLimiter.check(limitKey);
    if (!rate.allowed) {
      res.set('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded (max ${config.chatRateLimitMax} messages per ${config.chatRateLimitWindowMs / 1000}s). Try again in ${rate.retryAfterSec}s.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    // AI moderation check -> HTTP 422 if abusive
    const mod = await ai.moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({
        error: mod.reason || 'Message blocked by moderation.',
        reason: mod.reason,
        moderated: true,
      });
    }

    const message = db.insertChatMessage({
      matchId: match.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
    });

    await pubsub.publish(channelForMatch(match.id), {
      type: 'chat',
      matchId: match.id,
      message,
    });

    return res.status(201).json({ message });
  });

  // --- Ask the Match (M6b) ---
  router.post('/matches/:id/ask', async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: 'Please provide a question.' });
    }
    if (question.length > 300) {
      return res.status(400).json({ error: 'Question must be 300 characters or fewer.' });
    }

    const facts = matchService.getFacts(match.id);
    const result = await ai.answerMatchQuestion(question, facts);

    return res.json({
      answer: result.answer,
      grounded: result.grounded,
      refused: result.refused,
      source: result.source,
    });
  });

  // --- Admin Simulator Control (Admin Only!) ---
  router.post('/matches/:id/simulate', requireAdmin, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: `Match not found: ${req.params.id}` });

    const body = req.body || {};

    if (typeof body.paused === 'boolean') {
      const updated = db.setSimulatorPaused(match.id, body.paused);
      await pubsub.publish(channelForMatch(match.id), {
        type: 'simulator_state',
        matchId: match.id,
        paused: updated.simulatorPaused,
      });
      if (body.count === undefined && body.runs === undefined && !body.wicket && !body.extraType) {
        return res.json({
          match: updated,
          paused: updated.simulatorPaused,
          scoreboard: matchService.getScoreboard(match.id),
        });
      }
    }

    const count = Math.min(36, Math.max(1, Number.parseInt(String(body.count || 1), 10) || 1));
    const override = {};
    if (body.wicket === true) override.wicket = true;
    if (typeof body.wicketType === 'string') override.wicketType = body.wicketType;
    if (body.extraType === 'wide' || body.extraType === 'noball') {
      override.extraType = body.extraType;
      if (Number.isInteger(body.extraRuns)) override.extraRuns = body.extraRuns;
      if (Number.isInteger(body.batsmanRuns)) override.batsmanRuns = body.batsmanRuns;
    }
    if (Number.isInteger(body.runs)) override.runs = body.runs;
    if (typeof body.batter === 'string') override.batter = body.batter;
    if (typeof body.bowler === 'string') override.bowler = body.bowler;

    const results = [];
    for (let i = 0; i < count; i++) {
      const r = await simulator.bowlNextBall(match.id, i === 0 ? override : {});
      results.push(r);
    }

    const last = results[results.length - 1];
    return res.json({
      ball: last.ball,
      balls: results.map((r) => r.ball),
      scoreboard: last.scoreboard,
    });
  });

  return router;
}

module.exports = { createRouter };
