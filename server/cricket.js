'use strict';

const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

function computeRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return '0.00';
  return ((runs * 6) / legalBalls).toFixed(2);
}

function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = runsToBucket(actualRuns);
  const predIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1) {
    throw new Error(`Invalid prediction bucket: ${predictedBucket}`);
  }
  const diff = Math.abs(predIdx - actualIdx);
  let points = 0;
  if (diff === 0) points = 10;
  else if (diff === 1) points = 3;
  return { actualBucket, actualRuns, points };
}

function isLegalBall(ball) {
  if (typeof ball.legalBall === 'boolean') return ball.legalBall;
  return ball.extraType !== 'wide' && ball.extraType !== 'noball';
}

function getBallLabel(ball) {
  if (ball.wicket) {
    return ball.extraRuns > 0 ? `${ball.runs}W` : 'W';
  }
  if (ball.extraType === 'wide') {
    return ball.runs > 1 ? `${ball.runs}wd` : 'wd';
  }
  if (ball.extraType === 'noball') {
    return ball.runs > 1 ? `${ball.runs}nb` : 'nb';
  }
  if (ball.extraType === 'bye') {
    return `${ball.runs}b`;
  }
  if (ball.extraType === 'legbye') {
    return `${ball.runs}lb`;
  }
  return String(ball.runs);
}

function createEmptyInningsCard(inningsNum, battingTeamObj, bowlingTeamObj) {
  return {
    innings: inningsNum,
    battingTeam: battingTeamObj.code,
    battingTeamName: battingTeamObj.name,
    bowlingTeam: bowlingTeamObj.code,
    bowlingTeamName: bowlingTeamObj.name,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: '0.00',
    extras: { total: 0, wides: 0, noballs: 0, byes: 0, legbyes: 0 },
    batting: {},
    bowling: {},
    fallOfWickets: [],
    overTotals: {}, // overNum -> { over, runs, wickets, legalBalls, complete, balls: [] }
    complete: false,
    startedOvers: [],
  };
}

function ensureBatter(card, name) {
  if (!card.batting[name]) {
    card.batting[name] = {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: '0.0',
      out: false,
      dismissal: 'not out',
      order: Object.keys(card.batting).length + 1,
    };
  }
  return card.batting[name];
}

function ensureBowler(card, name) {
  if (!card.bowling[name]) {
    card.bowling[name] = {
      name,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      dots: 0,
      wides: 0,
      noballs: 0,
      economy: '0.00',
      order: Object.keys(card.bowling).length + 1,
    };
  }
  return card.bowling[name];
}

function computeInningsStats(match, balls, inningsNum) {
  const battingTeamObj = inningsNum === 1 ? match.teamA : match.teamB;
  const bowlingTeamObj = inningsNum === 1 ? match.teamB : match.teamA;
  const card = createEmptyInningsCard(inningsNum, battingTeamObj, bowlingTeamObj);

  const inningsBalls = balls.filter((b) => b.innings === inningsNum);
  const startedSet = new Set();

  for (const ball of inningsBalls) {
    startedSet.add(ball.over);
    card.runs += ball.runs;
    if (ball.wicket) card.wickets += 1;

    const legal = isLegalBall(ball);
    if (legal) card.legalBalls += 1;

    if (ball.extraType === 'wide') {
      card.extras.wides += ball.extraRuns;
      card.extras.total += ball.extraRuns;
    } else if (ball.extraType === 'noball') {
      card.extras.noballs += ball.extraRuns;
      card.extras.total += ball.extraRuns;
    } else if (ball.extraType === 'bye') {
      card.extras.byes += ball.extraRuns;
      card.extras.total += ball.extraRuns;
    } else if (ball.extraType === 'legbye') {
      card.extras.legbyes += ball.extraRuns;
      card.extras.total += ball.extraRuns;
    } else if (ball.extraRuns > 0) {
      card.extras.total += ball.extraRuns;
    }

    // Batting stats (wides don't count as ball faced)
    const batter = ensureBatter(card, ball.batter);
    ensureBatter(card, ball.nonStriker);
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.batsmanRuns;
    if (ball.batsmanRuns === 4) batter.fours += 1;
    if (ball.batsmanRuns === 6) batter.sixes += 1;

    if (ball.wicket) {
      const dismissedName = ball.dismissedPlayer || ball.batter;
      const dismissed = ensureBatter(card, dismissedName);
      dismissed.out = true;
      dismissed.dismissal =
        ball.wicketType === 'bowled'
          ? `b ${ball.bowler}`
          : ball.wicketType === 'lbw'
          ? `lbw b ${ball.bowler}`
          : ball.wicketType === 'run out'
          ? `run out (${ball.bowler})`
          : ball.wicketType === 'stumped'
          ? `st b ${ball.bowler}`
          : `c & b ${ball.bowler}`;
      card.fallOfWickets.push({
        wicket: card.wickets,
        score: card.runs,
        over: formatOvers(card.legalBalls),
        player: dismissedName,
      });
    }

    // Bowling stats (byes & legbyes don't go against bowler runs)
    const bowler = ensureBowler(card, ball.bowler);
    if (legal) bowler.legalBalls += 1;
    const bowlerConceded =
      ball.extraType === 'bye' || ball.extraType === 'legbye' ? 0 : ball.runs;
    bowler.runs += bowlerConceded;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'noball') bowler.noballs += 1;
    if (ball.wicket && ball.wicketType !== 'run out') bowler.wickets += 1;
    if (legal && bowlerConceded === 0) bowler.dots += 1;

    // Over breakdown
    if (!card.overTotals[ball.over]) {
      card.overTotals[ball.over] = {
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        complete: false,
        balls: [],
      };
    }
    const ov = card.overTotals[ball.over];
    ov.runs += ball.runs;
    if (ball.wicket) ov.wickets += 1;
    if (legal) ov.legalBalls += 1;
    if (ov.legalBalls >= 6) ov.complete = true;
    ov.balls.push({
      seq: ball.seq,
      label: getBallLabel(ball),
      runs: ball.runs,
      batsmanRuns: ball.batsmanRuns,
      extraType: ball.extraType,
      wicket: ball.wicket,
      legalBall: legal,
      ballInOver: ball.ballInOver,
    });
  }

  // Finalize derived metrics
  card.overs = formatOvers(card.legalBalls);
  card.runRate = computeRunRate(card.runs, card.legalBalls);
  card.startedOvers = Array.from(startedSet).sort((a, b) => a - b);

  const battingList = Object.values(card.batting)
    .sort((a, b) => a.order - b.order)
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0',
    }));

  const bowlingList = Object.values(card.bowling)
    .sort((a, b) => a.order - b.order)
    .map((bw) => ({
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy: computeRunRate(bw.runs, bw.legalBalls),
    }));

  const maxLegalBalls = match.oversPerInnings * 6;
  const maxWickets = 10;
  card.complete = card.legalBalls >= maxLegalBalls || card.wickets >= maxWickets;

  return {
    ...card,
    battingList,
    bowlingList,
    ballsCount: inningsBalls.length,
    overList: Object.values(card.overTotals).sort((a, b) => a.over - b.over),
  };
}

function getNextStrikeState(match, cycleBalls) {
  const maxLegalBalls = match.oversPerInnings * 6;
  const inn1 = computeInningsStats(match, cycleBalls, 1);
  const inn2 = computeInningsStats(match, cycleBalls, 2);

  let currentInnings = 1;
  let activeCard = inn1;
  let target = null;

  if (inn1.complete) {
    currentInnings = 2;
    activeCard = inn2;
    target = inn1.runs + 1;
  }

  const battingTeamObj = currentInnings === 1 ? match.teamA : match.teamB;
  const bowlingTeamObj = currentInnings === 1 ? match.teamB : match.teamA;

  const innBalls = cycleBalls.filter((b) => b.innings === currentInnings);
  const players = battingTeamObj.players;
  const bowlers = bowlingTeamObj.players.slice(6); // last 5 players are bowlers

  let striker = players[0];
  let nonStriker = players[1];
  let nextBatterIdx = 2;
  let currentBowler = bowlers[0];

  const completedOvers = Math.floor(activeCard.legalBalls / 6);
  const ballsInCurrentOver = activeCard.legalBalls % 6;
  const currentOver = completedOvers + 1;

  if (innBalls.length > 0) {
    // Reconstruct active crease cleanly from ball history
    const outSet = new Set();
    let lastStriker = players[0];
    let lastNonStriker = players[1];

    for (const ball of innBalls) {
      lastStriker = ball.batter;
      lastNonStriker = ball.nonStriker;
      if (ball.wicket) {
        outSet.add(ball.dismissedPlayer || ball.batter);
      }
      // Rotate strike on odd batsman runs or odd bye/legbye runs
      const rotateRuns =
        ball.extraType === 'wide' || ball.extraType === 'noball'
          ? ball.batsmanRuns
          : ball.runs;
      if (rotateRuns % 2 === 1) {
        [lastStriker, lastNonStriker] = [lastNonStriker, lastStriker];
      }
      // New batter replaces dismissed batter
      if (ball.wicket) {
        const nextBatter = players.find(
          (p) => !outSet.has(p) && p !== lastStriker && p !== lastNonStriker
        );
        if (nextBatter) {
          const dismissed = ball.dismissedPlayer || ball.batter;
          if (dismissed === lastStriker) lastStriker = nextBatter;
          else lastNonStriker = nextBatter;
        }
      }
      // End of over strike swap
      if (isLegalBall(ball) && ball.ballInOver === 6) {
        [lastStriker, lastNonStriker] = [lastNonStriker, lastStriker];
      }
    }

    striker = lastStriker;
    nonStriker = lastNonStriker;
    nextBatterIdx = outSet.size + 2;
  }

  // Bowler rotates every over without repeating back-to-back
  const bowlerIdx = Math.max(0, currentOver - 1) % bowlers.length;
  currentBowler = bowlers[bowlerIdx];

  const chasedTarget = target !== null && inn2.runs >= target;
  const inningsComplete = activeCard.complete || chasedTarget;
  const matchComplete = inn1.complete && (inn2.complete || chasedTarget);

  let resultText = null;
  if (matchComplete) {
    if (inn2.runs >= target) {
      const wicketsLeft = 10 - inn2.wickets;
      resultText = `${match.teamB.code} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (inn1.runs > inn2.runs) {
      const runMargin = inn1.runs - inn2.runs;
      resultText = `${match.teamA.code} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
    } else {
      resultText = 'Match tied!';
    }
  }

  return {
    currentInnings,
    battingTeamObj,
    bowlingTeamObj,
    striker,
    nonStriker,
    nextBatterIdx,
    currentBowler,
    completedOvers,
    ballsInCurrentOver,
    currentOver: Math.min(currentOver, match.oversPerInnings),
    maxLegalBalls,
    target,
    inn1,
    inn2,
    activeCard,
    inningsComplete,
    matchComplete,
    resultText,
  };
}

function computeScoreboard(match, cycleBalls, summaries = []) {
  const state = getNextStrikeState(match, cycleBalls);
  const { activeCard, inn1, inn2 } = state;

  const strikerStats = activeCard.battingList.find((b) => b.name === state.striker) || {
    name: state.striker,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: '0.0',
  };
  const nonStrikerStats = activeCard.battingList.find((b) => b.name === state.nonStriker) || {
    name: state.nonStriker,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: '0.0',
  };
  const bowlerStats = activeCard.bowlingList.find((bw) => bw.name === state.currentBowler) || {
    name: state.currentBowler,
    overs: '0.0',
    runs: 0,
    wickets: 0,
    economy: '0.00',
  };

  // Current over chips
  const displayOverNum =
    activeCard.ballsCount > 0 && state.ballsInCurrentOver === 0
      ? Math.max(1, state.completedOvers)
      : state.currentOver;
  const currentOverObj = activeCard.overTotals[displayOverNum] || {
    over: displayOverNum,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    complete: false,
    balls: [],
  };

  // Required runs / rate in 2nd innings
  let requiredRuns = null;
  let requiredBalls = null;
  let requiredRunRate = null;
  if (state.target !== null && !state.matchComplete) {
    requiredRuns = Math.max(0, state.target - inn2.runs);
    requiredBalls = Math.max(0, match.oversPerInnings * 6 - inn2.legalBalls);
    requiredRunRate = requiredBalls > 0 ? ((requiredRuns * 6) / requiredBalls).toFixed(2) : '0.00';
  }

  // Open prediction overs (strictly overs that have NOT started yet)
  const openOvers = [];
  if (!state.matchComplete) {
    for (let inn = state.currentInnings; inn <= 2; inn++) {
      const card = inn === 1 ? inn1 : inn2;
      if (card.complete) continue;
      for (let ov = 1; ov <= match.oversPerInnings; ov++) {
        if (!card.startedOvers.includes(ov)) {
          openOvers.push({ innings: inn, over: ov });
        }
      }
    }
  }

  const latestBall = cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] : null;

  return {
    matchId: match.id,
    title: match.title,
    series: match.series,
    venue: match.venue,
    format: match.format,
    oversPerInnings: match.oversPerInnings,
    cycle: match.currentCycle,
    status: state.matchComplete ? 'completed' : 'live',
    simulatorPaused: match.simulatorPaused,
    latestSeq: latestBall ? latestBall.seq : 0,

    // Primary headline stats
    innings: state.currentInnings,
    battingTeam: state.battingTeamObj.code,
    battingTeamName: state.battingTeamObj.name,
    bowlingTeam: state.bowlingTeamObj.code,
    bowlingTeamName: state.bowlingTeamObj.name,
    runs: activeCard.runs,
    wickets: activeCard.wickets,
    legalBalls: activeCard.legalBalls,
    overs: activeCard.overs,
    runRate: activeCard.runRate,
    extras: activeCard.extras,

    // Chase info
    target: state.target,
    requiredRuns,
    requiredBalls,
    requiredRunRate,
    matchComplete: state.matchComplete,
    resultText: state.resultText,

    // Active players & current over
    striker: strikerStats,
    nonStriker: nonStrikerStats,
    currentBowler: bowlerStats,
    currentOver: state.currentOver,
    displayOver: displayOverNum,
    currentOverBalls: currentOverObj.balls,
    currentOverRuns: currentOverObj.runs,

    // Predictions metadata
    openOvers,
    nextPredictableOver: openOvers[0] || null,

    // Full cards for both innings
    inningsCards: [inn1, inn2],
    inningsSummaries: summaries,

    // Recent balls (newest first)
    recentBalls: cycleBalls.slice(-20).reverse(),
  };
}

function buildMatchFactsSnapshot(match, scoreboard) {
  const activeCard = scoreboard.inningsCards[scoreboard.innings - 1];
  const allBatters = [];
  const allBowlers = [];
  for (const card of scoreboard.inningsCards) {
    for (const b of card.battingList) {
      allBatters.push({ ...b, team: card.battingTeam, innings: card.innings });
    }
    for (const bw of card.bowlingList) {
      allBowlers.push({ ...bw, team: card.bowlingTeam, innings: card.innings });
    }
  }

  const topScorer =
    [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const mostSixes =
    [...allBatters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] || null;
  const mostFours =
    [...allBatters].sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0] || null;

  return {
    matchTitle: match.title,
    venue: match.venue,
    format: match.format,
    oversPerInnings: match.oversPerInnings,
    currentInnings: scoreboard.innings,
    battingTeam: scoreboard.battingTeam,
    bowlingTeam: scoreboard.bowlingTeam,
    score: `${scoreboard.runs}/${scoreboard.wickets}`,
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
    extras: scoreboard.extras,
    target: scoreboard.target,
    requiredRuns: scoreboard.requiredRuns,
    requiredBalls: scoreboard.requiredBalls,
    requiredRunRate: scoreboard.requiredRunRate,
    resultText: scoreboard.resultText,
    striker: scoreboard.striker,
    nonStriker: scoreboard.nonStriker,
    currentBowler: scoreboard.currentBowler,
    topScorer,
    topWicketTaker: topWicketTaker && topWicketTaker.wickets > 0 ? topWicketTaker : null,
    mostSixes: mostSixes && mostSixes.sixes > 0 ? mostSixes : null,
    mostFours: mostFours && mostFours.fours > 0 ? mostFours : null,
    activeInningsFours: activeCard.battingList.reduce((acc, b) => acc + b.fours, 0),
    activeInningsSixes: activeCard.battingList.reduce((acc, b) => acc + b.sixes, 0),
    totalFours: allBatters.reduce((acc, b) => acc + b.fours, 0),
    totalSixes: allBatters.reduce((acc, b) => acc + b.sixes, 0),
    inningsSummaries: scoreboard.inningsCards.map((c) => ({
      innings: c.innings,
      battingTeam: c.battingTeam,
      bowlingTeam: c.bowlingTeam,
      runs: c.runs,
      wickets: c.wickets,
      overs: c.overs,
      runRate: c.runRate,
      extras: c.extras,
      fallOfWickets: c.fallOfWickets,
      overTotals: c.overList.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        complete: o.complete,
      })),
    })),
    batters: allBatters,
    bowlers: allBowlers,
    lastBall: scoreboard.recentBalls[0] || null,
    last5Balls: scoreboard.recentBalls.slice(0, 5),
  };
}

module.exports = {
  PREDICTION_BUCKETS,
  formatOvers,
  computeRunRate,
  runsToBucket,
  scorePrediction,
  isLegalBall,
  getBallLabel,
  computeInningsStats,
  getNextStrikeState,
  computeScoreboard,
  buildMatchFactsSnapshot,
};
