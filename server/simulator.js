'use strict';

const { getNextStrikeState } = require('./cricket');

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught', 'run out', 'stumped'];

function weightedRandom(items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function generateDeliveryOutcome(override = {}) {
  if (override.wicket) {
    const wicketType = override.wicketType || WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
    return {
      legalBall: true,
      runs: 0,
      batsmanRuns: 0,
      extraRuns: 0,
      extraType: null,
      wicket: true,
      wicketType,
    };
  }

  if (override.extraType === 'wide') {
    const extraRuns = Number.isInteger(override.extraRuns) ? override.extraRuns : 1;
    return {
      legalBall: false,
      runs: extraRuns,
      batsmanRuns: 0,
      extraRuns,
      extraType: 'wide',
      wicket: false,
      wicketType: null,
    };
  }

  if (override.extraType === 'noball') {
    const batRuns = Number.isInteger(override.batsmanRuns) ? override.batsmanRuns : 0;
    return {
      legalBall: false,
      runs: 1 + batRuns,
      batsmanRuns: batRuns,
      extraRuns: 1,
      extraType: 'noball',
      wicket: false,
      wicketType: null,
    };
  }

  if (Number.isInteger(override.runs) && override.runs >= 0 && override.runs <= 6) {
    return {
      legalBall: true,
      runs: override.runs,
      batsmanRuns: override.runs,
      extraRuns: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
    };
  }

  // Realistic T6/T20 ball distribution
  const choice = weightedRandom([
    { weight: 28, runs: 0, batsmanRuns: 0, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 28, runs: 1, batsmanRuns: 1, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 10, runs: 2, batsmanRuns: 2, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 2, runs: 3, batsmanRuns: 3, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 13, runs: 4, batsmanRuns: 4, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 7, runs: 6, batsmanRuns: 6, extraRuns: 0, extraType: null, legalBall: true, wicket: false },
    { weight: 5, runs: 0, batsmanRuns: 0, extraRuns: 0, extraType: null, legalBall: true, wicket: true },
    { weight: 4, runs: 1, batsmanRuns: 0, extraRuns: 1, extraType: 'wide', legalBall: false, wicket: false },
    { weight: 2, runs: 1, batsmanRuns: 0, extraRuns: 1, extraType: 'noball', legalBall: false, wicket: false },
    { weight: 1, runs: 1, batsmanRuns: 0, extraRuns: 1, extraType: 'legbye', legalBall: true, wicket: false },
  ]);

  return {
    legalBall: choice.legalBall,
    runs: choice.runs,
    batsmanRuns: choice.batsmanRuns,
    extraRuns: choice.extraRuns,
    extraType: choice.extraType,
    wicket: choice.wicket,
    wicketType: choice.wicket
      ? WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)]
      : null,
  };
}

function createSimulator({ db, matchService, intervalMs = 2500, cyclePauseMs = 10000 }) {
  let timer = null;
  let running = false;
  let matchPauseUntil = 0;

  async function bowlNextBall(matchId = 'demo', override = {}) {
    let match = db.getMatch(matchId);
    if (!match) throw new Error(`Match not found: ${matchId}`);

    let cycleBalls = db.getBallsForCycle(matchId, match.currentCycle);
    let state = getNextStrikeState(match, cycleBalls);

    // If match finished, advance cycle cleanly (seq keeps increasing monotonically!)
    if (state.matchComplete) {
      match = db.advanceCycle(matchId);
      cycleBalls = [];
      state = getNextStrikeState(match, cycleBalls);
    }

    const outcome = generateDeliveryOutcome(override);
    const ballInOver = outcome.legalBall
      ? state.ballsInCurrentOver + 1
      : state.ballsInCurrentOver + 1;

    const ballInput = {
      innings: state.currentInnings,
      over: state.currentOver,
      ballInOver: Math.min(6, Math.max(1, ballInOver)),
      legalBall: outcome.legalBall,
      runs: outcome.runs,
      batsmanRuns: outcome.batsmanRuns,
      extraRuns: outcome.extraRuns,
      extraType: outcome.extraType,
      wicket: outcome.wicket,
      wicketType: outcome.wicketType,
      dismissedPlayer: outcome.wicket ? state.striker : null,
      batter: override.batter || state.striker,
      nonStriker: state.nonStriker,
      bowler: override.bowler || state.currentBowler,
      battingTeam: state.battingTeamObj.code,
      bowlingTeam: state.bowlingTeamObj.code,
    };

    const result = await matchService.recordBall(matchId, ballInput);

    // Brief celebratory pause before looping to the next demo match cycle
    if (result.scoreboard.matchComplete) {
      matchPauseUntil = Date.now() + cyclePauseMs;
    }

    return result;
  }

  async function tick() {
    if (!running) return;
    try {
      const match = db.getMatch('demo');
      if (!match || match.simulatorPaused) return;
      if (Date.now() < matchPauseUntil) return;
      await bowlNextBall('demo');
    } catch (err) {
      console.warn(`[simulator] tick error: ${err.message}`);
    }
  }

  function start() {
    if (running) return;
    running = true;
    // Ensure at least a couple of initial balls exist immediately so first-time visitors see live stats right away
    const existingSeq = db.getLatestSeq('demo');
    if (existingSeq === 0) {
      bowlNextBall('demo').catch((err) => {
        console.warn(`[simulator] initial ball error: ${err.message}`);
      });
    }
    timer = setInterval(tick, intervalMs);
    timer.unref();
    console.log(`[simulator] Started for match "demo" (interval=${intervalMs}ms)`);
  }

  function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    bowlNextBall,
    isRunning: () => running,
  };
}

module.exports = { createSimulator, generateDeliveryOutcome };
