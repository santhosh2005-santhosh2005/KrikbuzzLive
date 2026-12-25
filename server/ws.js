'use strict';

const { WebSocketServer, WebSocket } = require('ws');
const { URL } = require('node:url');

function channelForMatch(matchId) {
  return `krikbuzz:match:${matchId}`;
}

/**
 * WebSocket Hub mounted at /ws?matchId=<id>&since=<seq>
 *
 * Guarantees for reconnecting clients:
 *  1. Before reading missed balls from DB, mark the client as `replaying = true`
 *     so any live broadcast arriving during replay is buffered (never interleaved).
 *  2. Send every missed ball with seq > since in strictly ascending seq order.
 *  3. Flush buffered live messages in order, skipping any ball with seq <= lastSentSeq.
 *  4. Pre-serialize each live broadcast JSON once for sub-10ms 50+ client fan-out.
 */
function createWsHub({ server, db, pubsub, matchService }) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map(); // matchId -> Set<clientState>
  const subscribedMatches = new Set();

  function getRoom(matchId) {
    let room = rooms.get(matchId);
    if (!room) {
      room = new Set();
      rooms.set(matchId, room);
    }
    return room;
  }

  async function ensureSubscribed(matchId) {
    if (subscribedMatches.has(matchId)) return;
    subscribedMatches.add(matchId);
    await pubsub.subscribe(channelForMatch(matchId), (event) => {
      broadcastToRoom(matchId, event);
    });
  }

  function safeSend(ws, raw) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }

  function sendEventToClient(client, event, preSerialized) {
    if (client.ws.readyState !== WebSocket.OPEN) return;

    if (event.type === 'ball') {
      const seq = Number(event.seq);
      if (seq <= client.lastSentSeq) return; // deduplicate strictly
      client.lastSentSeq = seq;
    }

    safeSend(client.ws, preSerialized || JSON.stringify(event));
  }

  function broadcastToRoom(matchId, event) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    // Strip internal origin field and serialize ONCE for all clients
    const cleanEvent = { ...event };
    delete cleanEvent._origin;
    const raw = JSON.stringify(cleanEvent);

    for (const client of room) {
      if (client.replaying) {
        client.buffer.push({ event: cleanEvent, raw });
      } else {
        sendEventToClient(client, cleanEvent, raw);
      }
    }
  }

  function handleUpgrade(req, socket, head) {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, parsedUrl);
    });
  }

  server.on('upgrade', handleUpgrade);

  wss.on('connection', async (ws, _req, parsedUrl) => {
    const matchId = parsedUrl.searchParams.get('matchId') || 'demo';
    const sinceParam = parsedUrl.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Number.parseInt(sinceParam, 10) : null;
    const sinceSeq =
      parsedSince !== null && Number.isFinite(parsedSince) && parsedSince >= 0
        ? parsedSince
        : null;

    const match = db.getMatch(matchId);
    if (!match) {
      safeSend(ws, JSON.stringify({ type: 'error', error: `Match not found: ${matchId}` }));
      ws.close(1008, 'Match not found');
      return;
    }

    await ensureSubscribed(matchId);

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      buffer: [],
      lastSentSeq: sinceSeq !== null ? sinceSeq : 0,
    };

    const room = getRoom(matchId);
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch (_) {}
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    });

    ws.on('error', () => {
      room.delete(client);
    });

    // Atomic replay step:
    // If client provided ?since=<seq>, send every missed ball (seq > since) in order BEFORE live ones!
    try {
      let replayedCount = 0;
      if (sinceSeq !== null) {
        const missed = db.getBallsSince(matchId, sinceSeq, 2000);
        for (const ball of missed) {
          if (ball.seq > client.lastSentSeq) {
            client.lastSentSeq = ball.seq;
            safeSend(ws, JSON.stringify({ type: 'ball', ...ball }));
            replayedCount += 1;
          }
        }
      } else {
        // Fresh client: set baseline to latest existing seq so only upcoming balls stream live
        client.lastSentSeq = db.getLatestSeq(matchId);
      }

      // Send sync/snapshot frame with full scoreboard after replay
      const scoreboard = matchService.getScoreboard(matchId);
      const leaderboard = db.getLeaderboard(matchId, 20);
      safeSend(
        ws,
        JSON.stringify({
          type: 'sync',
          matchId,
          latestSeq: scoreboard.latestSeq,
          replayedCount,
          scoreboard,
          leaderboard,
        })
      );

      // Flush any live events buffered during replay, preserving strict seq order
      client.replaying = false;
      const pending = client.buffer;
      client.buffer = [];
      for (const item of pending) {
        sendEventToClient(client, item.event, item.raw);
      }
    } catch (err) {
      client.replaying = false;
      safeSend(ws, JSON.stringify({ type: 'error', error: err.message }));
    }
  });

  // Heartbeat keep-alive every 25s
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          room.delete(client);
          try {
            client.ws.terminate();
          } catch (_) {}
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch (_) {}
      }
    }
  }, 25000);
  heartbeat.unref();

  function getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [mId, room] of rooms.entries()) {
      totalClients += room.size;
      byMatch[mId] = room.size;
    }
    return { totalClients, byMatch, pubsubMode: pubsub.mode };
  }

  function close() {
    clearInterval(heartbeat);
    server.off('upgrade', handleUpgrade);
    for (const room of rooms.values()) {
      for (const client of room) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch (_) {}
      }
    }
    rooms.clear();
    wss.close();
  }

  return {
    channelForMatch,
    broadcastToRoom,
    getStats,
    close,
  };
}

module.exports = { createWsHub, channelForMatch };
