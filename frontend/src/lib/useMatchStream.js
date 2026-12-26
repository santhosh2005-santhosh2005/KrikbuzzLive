import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE, apiFetch } from './api';

const LAST_SEQ_PREFIX = 'krikbuzz_last_seq_';
const SNAPSHOT_PREFIX = 'krikbuzz_snapshot_';

function readLastSeq(matchId) {
  try {
    const v = Number.parseInt(localStorage.getItem(`${LAST_SEQ_PREFIX}${matchId}`) || '0', 10);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}

function writeLastSeq(matchId, seq) {
  try {
    const prev = readLastSeq(matchId);
    if (seq > prev) localStorage.setItem(`${LAST_SEQ_PREFIX}${matchId}`, String(seq));
  } catch {}
}

function readSnapshot(matchId) {
  try {
    const raw = localStorage.getItem(`${SNAPSHOT_PREFIX}${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSnapshot(matchId, sb) {
  try {
    localStorage.setItem(`${SNAPSHOT_PREFIX}${matchId}`, JSON.stringify(sb));
  } catch {}
}

export function useMatchStream(matchId, { wicketNotifications = false } = {}) {
  const [scoreboard, setScoreboard] = useState(() => readSnapshot(matchId));
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chat, setChat] = useState([]);
  const [wsState, setWsState] = useState('connecting'); // connecting | live | replaying | offline
  const [replayedCount, setReplayedCount] = useState(0);
  const [lastSeq, setLastSeq] = useState(() => readLastSeq(matchId));
  const [wicketAlert, setWicketAlert] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [simulatorPaused, setSimulatorPaused] = useState(false);
  const [latestSummary, setLatestSummary] = useState(null);
  const [latencyMs, setLatencyMs] = useState(null);

  const lastSeqRef = useRef(readLastSeq(matchId));
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const attemptRef = useRef(0);
  const seenSeqRef = useRef(new Set());
  const wicketNotifRef = useRef(wicketNotifications);
  const mountedRef = useRef(true);
  const syncedRef = useRef(false);

  useEffect(() => {
    wicketNotifRef.current = wicketNotifications;
  }, [wicketNotifications]);

  const mergeBall = useCallback(
    (incoming) => {
      if (!incoming || !Number.isFinite(Number(incoming.seq))) return;
      const seq = Number(incoming.seq);
      if (seq > lastSeqRef.current) {
        lastSeqRef.current = seq;
        writeLastSeq(matchId, seq);
        setLastSeq(seq);
      }

      setBalls((prev) => {
        if (seenSeqRef.current.has(seq)) {
          return prev.map((b) => (b.seq === seq ? { ...b, ...incoming } : b));
        }
        seenSeqRef.current.add(seq);
        const next = [incoming, ...prev];
        next.sort((a, b) => b.seq - a.seq);
        return next.slice(0, 120);
      });
    },
    [matchId]
  );

  const triggerWicketAlert = useCallback((ball) => {
    const label = `${ball.dismissedPlayer || ball.batter} OUT (${ball.wicketType || 'out'}) · ${ball.bowler}`;
    setWicketAlert({ seq: ball.seq, text: label, ts: Date.now() });
    setTimeout(() => {
      if (mountedRef.current) {
        setWicketAlert((curr) => (curr && curr.seq === ball.seq ? null : curr));
      }
    }, 5200);

    if (
      wicketNotifRef.current &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification('WICKET! · Krikbuzz Live', {
          body: `${label} (${ball.battingTeam} ${ball.scoreboard?.runs ?? ''}/${ball.scoreboard?.wickets ?? ''})`,
          icon: '/icon.svg',
        });
      } catch {}
    }
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [detail, ballsRes, lbRes, chatRes] = await Promise.all([
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}`),
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0&limit=80`),
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`),
      ]);
      if (!mountedRef.current) return;

      if (detail.scoreboard) {
        setScoreboard(detail.scoreboard);
        setSimulatorPaused(Boolean(detail.scoreboard.simulatorPaused));
        writeSnapshot(matchId, detail.scoreboard);
        const summaries = detail.scoreboard.inningsSummaries || [];
        if (summaries.length > 0) setLatestSummary(summaries[summaries.length - 1]);
      }

      const sortedBalls = [...(ballsRes.balls || [])].sort((a, b) => b.seq - a.seq);
      seenSeqRef.current = new Set(sortedBalls.map((b) => b.seq));
      setBalls(sortedBalls);
      const maxBallSeq = sortedBalls.length > 0 ? sortedBalls[0].seq : 0;
      const effectiveSeq = Math.max(maxBallSeq, detail.scoreboard?.latestSeq || 0);
      lastSeqRef.current = effectiveSeq;
      writeLastSeq(matchId, effectiveSeq);
      setLastSeq(effectiveSeq);

      setLeaderboard(lbRes.leaderboard || []);
      setChat(chatRes.messages || []);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err.message || 'Could not reach Krikbuzz Live backend (port 3000).');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [matchId]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
      if (mountedRef.current) setLeaderboard(res.leaderboard || []);
    } catch {}
  }, [matchId]);

  useEffect(() => {
    mountedRef.current = true;
    syncedRef.current = false;
    seenSeqRef.current = new Set();
    lastSeqRef.current = readLastSeq(matchId);
    setLastSeq(lastSeqRef.current);
    setScoreboard(readSnapshot(matchId));
    setBalls([]);
    setLatestSummary(null);
    loadInitial();

    function connect() {
      if (!mountedRef.current) return;
      const wsBase = import.meta.env.VITE_WS_URL
        ? import.meta.env.VITE_WS_URL.replace(/\/+$/, '')
        : API_BASE
        ? API_BASE.replace(/^http/, 'ws')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      const isStaticHost =
        !API_BASE &&
        !import.meta.env.VITE_WS_URL &&
        /\.vercel\.app$/i.test(window.location.hostname);
      if (isStaticHost) {
        setWsState('offline');
        return;
      }
      const since = lastSeqRef.current || 0;
      const url = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      setWsState(attemptRef.current > 0 ? 'replaying' : 'connecting');

      let socket;
      try {
        socket = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (!mountedRef.current) return;
        attemptRef.current = 0;
        setWsState('live');
        const pingStart = performance.now();
        socket.send(JSON.stringify({ type: 'ping' }));
        socket._pingStart = pingStart;
      };

      socket.onmessage = (evt) => {
        if (!mountedRef.current) return;
        let msg;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return;
        }

        if (msg.type === 'pong' && socket._pingStart) {
          setLatencyMs(Math.max(1, Math.round(performance.now() - socket._pingStart)));
          return;
        }

        if (msg.type === 'ball') {
          mergeBall(msg);
          if (msg.scoreboard) {
            setScoreboard(msg.scoreboard);
            setSimulatorPaused(Boolean(msg.scoreboard.simulatorPaused));
            writeSnapshot(matchId, msg.scoreboard);
          }
          if (msg.wicket && syncedRef.current && attemptRef.current === 0) {
            triggerWicketAlert(msg);
          }
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
          );
        } else if (msg.type === 'sync') {
          syncedRef.current = true;
          setWsState('live');
          if (typeof msg.replayedCount === 'number' && msg.replayedCount > 0) {
            setReplayedCount(msg.replayedCount);
          }
          if (msg.scoreboard) {
            setScoreboard(msg.scoreboard);
            setSimulatorPaused(Boolean(msg.scoreboard.simulatorPaused));
            writeSnapshot(matchId, msg.scoreboard);
            const sums = msg.scoreboard.inningsSummaries || [];
            if (sums.length > 0) setLatestSummary(sums[sums.length - 1]);
          }
          if (Array.isArray(msg.leaderboard)) {
            setLeaderboard(msg.leaderboard);
          }
        } else if (msg.type === 'leaderboard' && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
        } else if (msg.type === 'chat' && msg.message) {
          setChat((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev, msg.message].slice(-80);
          });
        } else if (msg.type === 'innings_summary' && msg.summary) {
          setLatestSummary(msg.summary);
        } else if (msg.type === 'simulator_state') {
          setSimulatorPaused(Boolean(msg.paused));
        }
      };

      socket.onclose = () => {
        if (!mountedRef.current) return;
        setWsState('offline');
        scheduleReconnect();
      };

      socket.onerror = () => {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      };
    }

    function scheduleReconnect() {
      if (!mountedRef.current) return;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      attemptRef.current += 1;
      const base = Math.min(8000, 600 * Math.pow(1.6, Math.min(attemptRef.current, 6)));
      const delay = Math.round(base + Math.random() * 400);
      reconnectTimerRef.current = setTimeout(connect, delay);
    }

    connect();

    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
      }
    };
  }, [matchId, loadInitial, mergeBall, triggerWicketAlert]);

  const reconnectNow = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
    }
  }, []);

  return {
    scoreboard,
    balls,
    leaderboard,
    chat,
    wsState,
    replayedCount,
    lastSeq,
    wicketAlert,
    loading,
    error,
    simulatorPaused,
    latestSummary,
    latencyMs,
    reload: loadInitial,
    refreshLeaderboard,
    reconnectNow,
    dismissWicketAlert: () => setWicketAlert(null),
  };
}
