'use strict';

const {
  computeScoreboard,
  scorePrediction,
  isLegalBall,
  buildMatchFactsSnapshot,
} = require('./cricket');
const { channelForMatch } = require('./ws');
const ai = require('./ai');

function createMatchService({ db, pubsub }) {
  function getScoreboard(matchId) {
    const match = db.getMatch(matchId);
    if (!match) return null;
    const cycleBalls = db.getBallsForCycle(matchId, match.currentCycle);
    const summaries = db.getInningsSummaries(matchId, match.currentCycle);
    return computeScoreboard(match, cycleBalls, summaries);
  }

  function getMatchListWithScores() {
    const matches = db.listMatches();
    return matches.map((m) => {
      const sb = getScoreboard(m.id);
      return {
        id: m.id,
        title: m.title,
        series: m.series,
        venue: m.venue,
        format: m.format,
        oversPerInnings: m.oversPerInnings,
        status: sb.status,
        cycle: m.currentCycle,
        battingTeam: sb.battingTeam,
        bowlingTeam: sb.bowlingTeam,
        runs: sb.runs,
        wickets: sb.wickets,
        overs: sb.overs,
        runRate: sb.runRate,
        target: sb.target,
        latestSeq: sb.latestSeq,
        resultText: sb.resultText,
        simulatorPaused: m.simulatorPaused,
        teamA: { code: m.teamA.code, name: m.teamA.name, color: m.teamA.color },
        teamB: { code: m.teamB.code, name: m.teamB.name, color: m.teamB.color },
      };
    });
  }

  function getFacts(matchId) {
    const match = db.getMatch(matchId);
    if (!match) return null;
    const sb = getScoreboard(matchId);
    return buildMatchFactsSnapshot(match, sb);
  }

  async function scoreOverIfComplete(matchId, cycle, innings, over, scoreboard) {
    const innCard = scoreboard.inningsCards[innings - 1];
    if (!innCard) return [];
    const overObj = innCard.overTotals[over];
    const overEnded =
      overObj && (overObj.complete || innCard.complete || scoreboard.matchComplete);
    if (!overEnded) return [];

    const unscored = db.getUnscoredPredictionsForOver(matchId, cycle, innings, over);
    if (unscored.length === 0) return [];

    const scoredResults = [];
    for (const pred of unscored) {
      const { actualBucket, actualRuns, points } = scorePrediction(pred.bucket, overObj.runs);
      db.scorePrediction(pred.id, actualRuns, actualBucket, points);
      scoredResults.push({ ...pred, actualRuns, actualBucket, pointsAwarded: points });
    }

    const leaderboard = db.getLeaderboard(matchId, 50);
    await pubsub.publish(channelForMatch(matchId), {
      type: 'leaderboard',
      matchId,
      innings,
      over,
      actualRuns: overObj.runs,
      leaderboard,
    });

    return scoredResults;
  }

  async function recordBall(matchId, ballInput) {
    const match = db.getMatch(matchId);
    if (!match) throw new Error(`Match not found: ${matchId}`);

    // Persist ball atomically with strictly increasing seq
    const ball = db.insertBall({
      matchId,
      cycle: match.currentCycle,
      ...ballInput,
    });

    // Compute updated scoreboard from persisted balls
    const updatedMatch = db.getMatch(matchId);
    const cycleBalls = db.getBallsForCycle(matchId, updatedMatch.currentCycle);
    const summaries = db.getInningsSummaries(matchId, updatedMatch.currentCycle);
    const scoreboard = computeScoreboard(updatedMatch, cycleBalls, summaries);

    const innCard = scoreboard.inningsCards[ball.innings - 1];
    const overObj = innCard?.overTotals?.[ball.over];
    const overComplete = Boolean(overObj && overObj.complete);
    const inningsComplete = Boolean(innCard && innCard.complete);

    // 1. Immediately broadcast ball & scoreboard (ZERO waiting on AI!)
    await pubsub.publish(channelForMatch(matchId), {
      type: 'ball',
      ...ball,
      legalBall: isLegalBall(ball),
      overComplete,
      inningsComplete,
      matchComplete: scoreboard.matchComplete,
      scoreboard,
    });

    // 2. Score predictions if the over (or innings) just completed
    await scoreOverIfComplete(matchId, updatedMatch.currentCycle, ball.innings, ball.over, scoreboard);

    // 3. Fire-and-forget async AI commentary (NEVER blocks the live feed!)
    ai.generateBallCommentary(ball, {
      battingTeam: ball.battingTeam,
      runs: innCard ? innCard.runs : scoreboard.runs,
      wickets: innCard ? innCard.wickets : scoreboard.wickets,
    })
      .then((commentary) => {
        if (!commentary) return;
        db.updateBallCommentary(matchId, ball.seq, commentary);
        return pubsub.publish(channelForMatch(matchId), {
          type: 'commentary',
          matchId,
          seq: ball.seq,
          commentary,
        });
      })
      .catch((err) => {
        if (/database is not open/i.test(err.message)) return;
        console.warn(`[ai] Commentary error for seq ${ball.seq}: ${err.message}`);
      });

    // 4. Fire-and-forget G2 AI Innings Summary when an innings finishes
    if (inningsComplete && !summaries.some((s) => s.innings === ball.innings)) {
      ai.generateInningsSummary(innCard)
        .then((res) => {
          const saved = db.upsertInningsSummary({
            matchId,
            cycle: updatedMatch.currentCycle,
            innings: ball.innings,
            battingTeam: innCard.battingTeam,
            summary: res.summary,
            highlights: res.highlights,
          });
          return pubsub.publish(channelForMatch(matchId), {
            type: 'innings_summary',
            matchId,
            summary: saved,
          });
        })
        .catch((err) => {
          if (/database is not open/i.test(err.message)) return;
          console.warn(`[ai] Innings summary error: ${err.message}`);
        });
    }

    return { ball, scoreboard };
  }

  return {
    getScoreboard,
    getMatchListWithScores,
    getFacts,
    recordBall,
    scoreOverIfComplete,
  };
}

module.exports = { createMatchService };
