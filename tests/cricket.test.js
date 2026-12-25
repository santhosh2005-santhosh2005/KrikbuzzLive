'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  formatOvers,
  computeRunRate,
  runsToBucket,
  scorePrediction,
  computeScoreboard,
  buildMatchFactsSnapshot,
} = require('../server/cricket');
const { DEMO_MATCH } = require('../server/db');
const { verifyGroundedNumbers, answerDeterministic, moderateChatMessage, setAiConfig } = require('../server/ai');
const { SlidingWindowRateLimiter } = require('../server/ratelimit');

setAiConfig({ geminiApiKey: '', groqApiKey: '', openrouterApiKey: '' });

describe('Cricket Rules Engine', () => {
  it('formats overs strictly from legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(10), '1.4');
    assert.equal(formatOvers(36), '6.0');
  });

  it('computes run rate accurately', () => {
    assert.equal(computeRunRate(0, 0), '0.00');
    assert.equal(computeRunRate(12, 6), '12.00');
    assert.equal(computeRunRate(9, 4), '13.50');
  });

  it('maps runs to buckets and scores exact=10, adjacent=3, far=0', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');
    assert.equal(runsToBucket(24), '11+');

    assert.equal(scorePrediction('0-5', 3).points, 10);
    assert.equal(scorePrediction('0-5', 8).points, 3);
    assert.equal(scorePrediction('0-5', 14).points, 0);

    assert.equal(scorePrediction('6-10', 4).points, 3);
    assert.equal(scorePrediction('6-10', 7).points, 10);
    assert.equal(scorePrediction('6-10', 12).points, 3);

    assert.equal(scorePrediction('11+', 2).points, 0);
    assert.equal(scorePrediction('11+', 9).points, 3);
    assert.equal(scorePrediction('11+', 15).points, 10);
  });

  it('computes scoreboard accurately with extras (wides & no-balls do not increment overs)', () => {
    const match = {
      ...DEMO_MATCH,
      oversPerInnings: 2,
      currentCycle: 1,
      simulatorPaused: false,
    };
    const balls = [
      {
        seq: 1, cycle: 1, innings: 1, over: 1, ballInOver: 1, legalBall: true,
        runs: 4, batsmanRuns: 4, extraRuns: 0, extraType: null, wicket: false,
        batter: 'R. Sharma', nonStriker: 'V. Kohli', bowler: 'A. Carey',
        battingTeam: 'IND', bowlingTeam: 'AUS', timestamp: '2026-01-01T00:00:01Z',
      },
      {
        seq: 2, cycle: 1, innings: 1, over: 1, ballInOver: 2, legalBall: false,
        runs: 1, batsmanRuns: 0, extraRuns: 1, extraType: 'wide', wicket: false,
        batter: 'R. Sharma', nonStriker: 'V. Kohli', bowler: 'A. Carey',
        battingTeam: 'IND', bowlingTeam: 'AUS', timestamp: '2026-01-01T00:00:02Z',
      },
      {
        seq: 3, cycle: 1, innings: 1, over: 1, ballInOver: 2, legalBall: false,
        runs: 5, batsmanRuns: 4, extraRuns: 1, extraType: 'noball', wicket: false,
        batter: 'R. Sharma', nonStriker: 'V. Kohli', bowler: 'A. Carey',
        battingTeam: 'IND', bowlingTeam: 'AUS', timestamp: '2026-01-01T00:00:03Z',
      },
      {
        seq: 4, cycle: 1, innings: 1, over: 1, ballInOver: 2, legalBall: true,
        runs: 0, batsmanRuns: 0, extraRuns: 0, extraType: null, wicket: true,
        wicketType: 'bowled', dismissedPlayer: 'R. Sharma',
        batter: 'R. Sharma', nonStriker: 'V. Kohli', bowler: 'A. Carey',
        battingTeam: 'IND', bowlingTeam: 'AUS', timestamp: '2026-01-01T00:00:04Z',
      },
    ];

    const sb = computeScoreboard(match, balls, []);
    assert.equal(sb.runs, 10);
    assert.equal(sb.wickets, 1);
    assert.equal(sb.legalBalls, 2); // Only balls 1 and 4 are legal!
    assert.equal(sb.overs, '0.2');
    assert.equal(sb.runRate, '30.00');
    assert.equal(sb.extras.total, 2);
    assert.equal(sb.extras.wides, 1);
    assert.equal(sb.extras.noballs, 1);
    assert.deepEqual(sb.openOvers, [
      { innings: 1, over: 2 },
      { innings: 2, over: 1 },
      { innings: 2, over: 2 },
    ]);

    // Grounded QA verification
    const facts = buildMatchFactsSnapshot(match, sb);
    const topQ = answerDeterministic('Who is the top scorer?', facts);
    assert.match(topQ.answer, /R\. Sharma/);
    assert.match(topQ.answer, /8/); // 4 + 4 off the noball

    const weatherQ = answerDeterministic('What is the weather forecast tomorrow?', facts);
    assert.equal(weatherQ.refused, true);
  });
});

describe('AI Grounding & Safety Guards', () => {
  it('blocks ungrounded numbers hallucinated by an LLM', () => {
    const facts = { runs: 42, wickets: 2, overs: '3.0', topScorer: { name: 'V. Kohli', runs: 25 } };
    assert.equal(verifyGroundedNumbers('V. Kohli has scored 25 runs out of 42.', facts).ok, true);
    const bad = verifyGroundedNumbers('V. Kohli scored 89 runs in a crowd of 40000.', facts);
    assert.equal(bad.ok, false);
    assert.equal(bad.ungroundedNumber, '89');
  });

  it('flags abusive chat messages including simple leetspeak', async () => {
    assert.equal((await moderateChatMessage('What a cracking six!')).allowed, true);
    assert.equal((await moderateChatMessage('You are an idiot loser')).allowed, false);
    assert.equal((await moderateChatMessage('f*ck you')).allowed, false);
    assert.equal((await moderateChatMessage('go d1e already')).allowed, false); // leetspeak caught!
    assert.equal((await moderateChatMessage('kill yourself')).allowed, false);
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('allows 5 messages in 10 seconds and blocks the 6th until window rolls', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10000);
    const t0 = 100000;
    for (let i = 0; i < 5; i++) {
      assert.equal(limiter.check('u1', t0 + i * 500).allowed, true);
    }
    const sixth = limiter.check('u1', t0 + 3000);
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterSec >= 1);

    // After 10s passes from first message, allowed again
    assert.equal(limiter.check('u1', t0 + 10001).allowed, true);
  });
});
