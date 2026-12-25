'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DEMO_MATCH = {
  id: 'demo',
  title: 'IND vs AUS · T6 Live Clash',
  series: 'Krikbuzz Premier Showcase',
  venue: 'M. Chinnaswamy Stadium, Bengaluru',
  format: 'T6',
  oversPerInnings: 6,
  status: 'live',
  teamA: {
    code: 'IND',
    name: 'India',
    color: '#2563eb',
    players: [
      'R. Sharma',
      'V. Kohli',
      'S. Yadav',
      'H. Pandya',
      'R. Pant',
      'R. Jadeja',
      'A. Patel',
      'J. Bumrah',
      'M. Siraj',
      'A. Singh',
      'K. Yadav',
    ],
  },
  teamB: {
    code: 'AUS',
    name: 'Australia',
    color: '#f59e0b',
    players: [
      'T. Head',
      'D. Warner',
      'M. Marsh',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'A. Carey',
      'P. Cummins',
      'M. Starc',
      'J. Hazlewood',
      'A. Zampa',
    ],
  },
};

function plain(row) {
  return row ? { ...row } : null;
}

function plainAll(rows) {
  return rows.map((r) => ({ ...r }));
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function createDb(dbPath, options = {}) {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      series TEXT NOT NULL,
      venue TEXT NOT NULL,
      format TEXT NOT NULL,
      overs_per_innings INTEGER NOT NULL,
      team_a_json TEXT NOT NULL,
      team_b_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      next_seq INTEGER NOT NULL DEFAULT 1,
      simulator_paused INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      legal_ball INTEGER NOT NULL,
      runs INTEGER NOT NULL,
      batsman_runs INTEGER NOT NULL,
      extra_runs INTEGER NOT NULL,
      extra_type TEXT,
      wicket INTEGER NOT NULL,
      wicket_type TEXT,
      dismissed_player TEXT,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      commentary TEXT,
      timestamp TEXT NOT NULL,
      UNIQUE(match_id, seq),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points_awarded INTEGER,
      scored INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE(match_id, cycle, user_id, innings, over_num),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pred_lookup ON predictions(match_id, cycle, innings, over_num);
    CREATE INDEX IF NOT EXISTS idx_pred_match_user ON predictions(match_id, user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      batting_team TEXT NOT NULL,
      summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  const oversPerInnings = options.demoOversPerInnings || DEMO_MATCH.oversPerInnings;
  const now = new Date().toISOString();

  // Seed demo match if missing
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(`
      INSERT INTO matches (
        id, title, series, venue, format, overs_per_innings,
        team_a_json, team_b_json, status, current_cycle, next_seq,
        simulator_paused, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, 1, 0, ?, ?)
    `).run(
      DEMO_MATCH.id,
      `IND vs AUS · T${oversPerInnings} Live Clash`,
      DEMO_MATCH.series,
      DEMO_MATCH.venue,
      `T${oversPerInnings}`,
      oversPerInnings,
      JSON.stringify(DEMO_MATCH.teamA),
      JSON.stringify(DEMO_MATCH.teamB),
      now,
      now
    );
  }

  // Seed admin account if configured and missing
  if (options.adminEmail && options.adminPassword) {
    const email = options.adminEmail.toLowerCase();
    const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!existingAdmin) {
      db.prepare(`
        INSERT INTO users (id, email, name, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, 'admin', ?)
      `).run(
        `usr_${crypto.randomUUID().slice(0, 12)}`,
        email,
        options.adminName || 'Match Admin',
        hashPassword(options.adminPassword),
        now
      );
    }
  }

  // --- Helper methods ---
  function formatMatch(row) {
    if (!row) return null;
    const teamA = JSON.parse(row.team_a_json);
    const teamB = JSON.parse(row.team_b_json);
    return {
      id: row.id,
      title: row.title,
      series: row.series,
      venue: row.venue,
      format: row.format,
      oversPerInnings: row.overs_per_innings,
      teamA,
      teamB,
      status: row.status,
      currentCycle: row.current_cycle,
      nextSeq: row.next_seq,
      simulatorPaused: Boolean(row.simulator_paused),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function formatBall(row) {
    if (!row) return null;
    return {
      seq: row.seq,
      matchId: row.match_id,
      cycle: row.cycle,
      innings: row.innings,
      over: row.over_num,
      ballInOver: row.ball_in_over,
      legalBall: Boolean(row.legal_ball),
      runs: row.runs,
      batsmanRuns: row.batsman_runs,
      extraRuns: row.extra_runs,
      extraType: row.extra_type || null,
      wicket: Boolean(row.wicket),
      wicketType: row.wicket_type || null,
      dismissedPlayer: row.dismissed_player || null,
      batter: row.batter,
      nonStriker: row.non_striker,
      bowler: row.bowler,
      battingTeam: row.batting_team,
      bowlingTeam: row.bowling_team,
      commentary: row.commentary || null,
      timestamp: row.timestamp,
    };
  }

  function formatPrediction(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      cycle: row.cycle,
      userId: row.user_id,
      userName: row.user_name,
      innings: row.innings,
      over: row.over_num,
      bucket: row.bucket,
      actualRuns: row.actual_runs,
      actualBucket: row.actual_bucket,
      pointsAwarded: row.points_awarded,
      scored: Boolean(row.scored),
      createdAt: row.created_at,
      scoredAt: row.scored_at,
    };
  }

  function formatChat(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      userId: row.user_id,
      userName: row.user_name,
      userRole: row.user_role,
      text: row.text,
      createdAt: row.created_at,
    };
  }

  function formatSummary(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      cycle: row.cycle,
      innings: row.innings,
      battingTeam: row.batting_team,
      summary: row.summary,
      highlights: JSON.parse(row.highlights_json),
      createdAt: row.created_at,
    };
  }

  function withTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch (_) {}
      throw err;
    }
  }

  return {
    raw: db,
    close() {
      db.close();
    },

    // Users
    createUser({ email, name, password, role = 'fan' }) {
      const normalized = email.trim().toLowerCase();
      const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();
      const passwordHash = hashPassword(password);
      db.prepare(`
        INSERT INTO users (id, email, name, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, normalized, name.trim(), passwordHash, role, createdAt);
      return { id, email: normalized, name: name.trim(), role, createdAt };
    },

    findUserByEmail(email) {
      const row = db
        .prepare('SELECT id, email, name, password_hash, role, created_at FROM users WHERE email = ?')
        .get(email.trim().toLowerCase());
      return plain(row);
    },

    findUserById(id) {
      const row = db
        .prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?')
        .get(id);
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        createdAt: row.created_at,
      };
    },

    // Matches
    listMatches() {
      const rows = db.prepare('SELECT * FROM matches ORDER BY id ASC').all();
      return rows.map(formatMatch);
    },

    getMatch(matchId) {
      const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      return formatMatch(row);
    },

    setSimulatorPaused(matchId, paused) {
      db.prepare('UPDATE matches SET simulator_paused = ?, updated_at = ? WHERE id = ?').run(
        paused ? 1 : 0,
        new Date().toISOString(),
        matchId
      );
      return this.getMatch(matchId);
    },

    advanceCycle(matchId) {
      return withTransaction(() => {
        const match = this.getMatch(matchId);
        if (!match) return null;
        const nextCycle = match.currentCycle + 1;
        db.prepare(
          'UPDATE matches SET current_cycle = ?, status = ?, updated_at = ? WHERE id = ?'
        ).run(nextCycle, 'live', new Date().toISOString(), matchId);
        return this.getMatch(matchId);
      });
    },

    // Balls
    getBallsSince(matchId, sinceSeq = 0, limit = 500) {
      const rows = db
        .prepare(
          `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`
        )
        .all(matchId, sinceSeq, limit);
      return rows.map(formatBall);
    },

    getBallsForCycle(matchId, cycle) {
      const rows = db
        .prepare(
          `SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC`
        )
        .all(matchId, cycle);
      return rows.map(formatBall);
    },

    getLatestSeq(matchId) {
      const row = db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
        .get(matchId);
      return row ? row.max_seq : 0;
    },

    insertBall(ballData) {
      return withTransaction(() => {
        const matchRow = db.prepare('SELECT next_seq, current_cycle FROM matches WHERE id = ?').get(ballData.matchId);
        if (!matchRow) {
          throw new Error(`Match not found: ${ballData.matchId}`);
        }
        const seq = matchRow.next_seq;
        const cycle = ballData.cycle ?? matchRow.current_cycle;
        const timestamp = ballData.timestamp || new Date().toISOString();

        db.prepare(`
          INSERT INTO balls (
            match_id, seq, cycle, innings, over_num, ball_in_over, legal_ball,
            runs, batsman_runs, extra_runs, extra_type,
            wicket, wicket_type, dismissed_player,
            batter, non_striker, bowler, batting_team, bowling_team,
            commentary, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          ballData.matchId,
          seq,
          cycle,
          ballData.innings,
          ballData.over,
          ballData.ballInOver,
          ballData.legalBall ? 1 : 0,
          ballData.runs,
          ballData.batsmanRuns,
          ballData.extraRuns,
          ballData.extraType || null,
          ballData.wicket ? 1 : 0,
          ballData.wicketType || null,
          ballData.dismissedPlayer || null,
          ballData.batter,
          ballData.nonStriker,
          ballData.bowler,
          ballData.battingTeam,
          ballData.bowlingTeam,
          ballData.commentary || null,
          timestamp
        );

        db.prepare('UPDATE matches SET next_seq = ?, updated_at = ? WHERE id = ?').run(
          seq + 1,
          timestamp,
          ballData.matchId
        );

        const inserted = db
          .prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?')
          .get(ballData.matchId, seq);
        return formatBall(inserted);
      });
    },

    updateBallCommentary(matchId, seq, commentary) {
      db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(
        commentary,
        matchId,
        seq
      );
    },

    // Predictions
    createPrediction({ matchId, cycle, userId, userName, innings, over, bucket }) {
      const id = `prd_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO predictions (
          id, match_id, cycle, user_id, user_name, innings, over_num, bucket, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, matchId, cycle, userId, userName, innings, over, bucket, createdAt);
      const row = db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
      return formatPrediction(row);
    },

    getUserPredictions(matchId, cycle, userId) {
      const rows = db
        .prepare(
          `SELECT * FROM predictions
           WHERE match_id = ? AND cycle = ? AND user_id = ?
           ORDER BY innings ASC, over_num ASC`
        )
        .all(matchId, cycle, userId);
      return rows.map(formatPrediction);
    },

    getUnscoredPredictionsForOver(matchId, cycle, innings, over) {
      const rows = db
        .prepare(
          `SELECT * FROM predictions
           WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND scored = 0`
        )
        .all(matchId, cycle, innings, over);
      return rows.map(formatPrediction);
    },

    scorePrediction(id, actualRuns, actualBucket, pointsAwarded) {
      db.prepare(`
        UPDATE predictions
        SET actual_runs = ?, actual_bucket = ?, points_awarded = ?, scored = 1, scored_at = ?
        WHERE id = ?
      `).run(actualRuns, actualBucket, pointsAwarded, new Date().toISOString(), id);
    },

    getLeaderboard(matchId, limit = 50) {
      const rows = db
        .prepare(`
          SELECT
            user_id,
            MAX(user_name) AS user_name,
            COALESCE(SUM(COALESCE(points_awarded, 0)), 0) AS points,
            COUNT(*) AS predictions_count,
            SUM(CASE WHEN scored = 1 THEN 1 ELSE 0 END) AS scored_count,
            SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) AS exact_hits,
            SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) AS adjacent_hits
          FROM predictions
          WHERE match_id = ?
          GROUP BY user_id
          ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, user_name ASC
          LIMIT ?
        `)
        .all(matchId, limit);

      return plainAll(rows).map((r, idx) => ({
        rank: idx + 1,
        userId: r.user_id,
        name: r.user_name,
        points: Number(r.points) || 0,
        predictionsCount: Number(r.predictions_count) || 0,
        scoredCount: Number(r.scored_count) || 0,
        exactHits: Number(r.exact_hits) || 0,
        adjacentHits: Number(r.adjacent_hits) || 0,
      }));
    },

    // Chat
    insertChatMessage({ matchId, userId, userName, userRole, text }) {
      const id = `msg_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, matchId, userId, userName, userRole, text, createdAt);
      const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
      return formatChat(row);
    },

    getRecentChat(matchId, limit = 50) {
      const rows = db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`
        )
        .all(matchId, limit);
      return rows.map(formatChat);
    },

    // Innings summaries (G2)
    upsertInningsSummary({ matchId, cycle, innings, battingTeam, summary, highlights }) {
      const id = `sum_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO innings_summaries (
          id, match_id, cycle, innings, batting_team, summary, highlights_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
          summary = excluded.summary,
          highlights_json = excluded.highlights_json
      `).run(id, matchId, cycle, innings, battingTeam, summary, JSON.stringify(highlights), createdAt);
      const row = db
        .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? AND innings = ?')
        .get(matchId, cycle, innings);
      return formatSummary(row);
    },

    getInningsSummaries(matchId, cycle) {
      const rows = db
        .prepare(
          'SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC'
        )
        .all(matchId, cycle);
      return rows.map(formatSummary);
    },
  };
}

module.exports = {
  createDb,
  hashPassword,
  verifyPassword,
  DEMO_MATCH,
};
