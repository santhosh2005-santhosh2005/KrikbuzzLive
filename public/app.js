'use strict';

(() => {
  const MATCH_ID = 'demo';
  const STORAGE_KEYS = {
    token: 'krikbuzz_token',
    user: 'krikbuzz_user',
    lastSeq: `krikbuzz_last_seq_${MATCH_ID}`,
    scoreboard: `krikbuzz_scoreboard_${MATCH_ID}`,
    notifications: 'krikbuzz_wicket_notify',
  };

  const state = {
    token: localStorage.getItem(STORAGE_KEYS.token) || null,
    user: safeJsonParse(localStorage.getItem(STORAGE_KEYS.user)),
    authMode: 'login',
    lastSeq: Number.parseInt(localStorage.getItem(STORAGE_KEYS.lastSeq) || '0', 10) || 0,
    scoreboard: safeJsonParse(localStorage.getItem(STORAGE_KEYS.scoreboard)),
    ballsBySeq: new Map(), // seq -> ball
    ballsOrder: [],
    leaderboard: [],
    myPredictions: [],
    chatMessages: [],
    ws: null,
    reconnectAttempts: 0,
    reconnectTimer: null,
    notificationsEnabled: localStorage.getItem(STORAGE_KEYS.notifications) === 'true',
    wicketBannerTimer: null,
    recognition: null,
  };

  const $ = (id) => document.getElementById(id);

  function safeJsonParse(raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(text, kind = 'ok') {
    const stack = $('toast-stack');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function setConnState(status, label) {
    const pill = $('conn-pill');
    pill.className = `conn-pill conn-${status}`;
    $('conn-label').textContent = label;
    $('offline-banner').classList.toggle('hidden', status !== 'offline');
  }

  const API_BASE = String(window.__KRIKBUZZ_API_URL__ || '').replace(/\/+$/, '');

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
    const res = await fetch(url, { ...options, headers });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // --- Ball chip helper ---
  function ballChipClass(ball) {
    if (ball.wicket) return 'wicket';
    if (ball.extraType === 'wide' || ball.extraType === 'noball' || ball.extraType === 'bye' || ball.extraType === 'legbye') {
      return 'extra';
    }
    if (ball.batsmanRuns === 6) return 'six';
    if (ball.batsmanRuns === 4) return 'four';
    if (ball.runs === 0) return 'dot';
    return 'run';
  }

  function ballChipLabel(ball) {
    if (ball.label) return ball.label;
    if (ball.wicket) return ball.extraRuns > 0 ? `${ball.runs}W` : 'W';
    if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'wd';
    if (ball.extraType === 'noball') return ball.runs > 1 ? `${ball.runs}nb` : 'nb';
    if (ball.extraType === 'bye') return `${ball.runs}b`;
    if (ball.extraType === 'legbye') return `${ball.runs}lb`;
    return String(ball.runs);
  }

  // --- Rendering: Scoreboard ---
  function renderScoreboard(sb) {
    if (!sb) return;
    state.scoreboard = sb;
    try { localStorage.setItem(STORAGE_KEYS.scoreboard, JSON.stringify(sb)); } catch {}

    $('match-title').textContent = sb.title || 'Live Match';
    $('match-series').textContent = sb.series || 'Krikbuzz Live';
    $('match-venue').textContent = sb.venue || '';
    $('batting-team').textContent = sb.battingTeam;
    $('bowling-team').textContent = sb.bowlingTeam;
    $('innings-pill').textContent = sb.innings === 1 ? '1st Inn' : '2nd Inn';
    $('score-display').textContent = `${sb.runs}/${sb.wickets}`;
    $('overs-display').textContent = `(${sb.overs} / ${sb.oversPerInnings} ov)`;
    $('crr-display').textContent = sb.runRate;
    $('seq-display').textContent = `#${sb.latestSeq || state.lastSeq}`;

    const badge = $('match-status-badge');
    if (sb.matchComplete) {
      badge.innerHTML = 'FINAL';
    } else if (sb.simulatorPaused) {
      badge.innerHTML = 'PAUSED';
    } else {
      badge.innerHTML = '<span class="live-dot" aria-hidden="true"></span> LIVE';
    }

    const pauseBtn = $('sim-pause-btn');
    if (pauseBtn) {
      pauseBtn.textContent = sb.simulatorPaused ? 'Resume' : 'Pause';
    }

    const targetPill = $('target-pill');
    const rrrPill = $('rrr-pill');
    const chaseText = $('chase-text');
    if (sb.target !== null) {
      targetPill.classList.remove('hidden');
      $('target-display').textContent = sb.target;
      if (!sb.matchComplete) {
        rrrPill.classList.remove('hidden');
        $('rrr-display').textContent = sb.requiredRunRate;
        chaseText.classList.remove('hidden');
        chaseText.textContent = `${sb.battingTeam} need ${sb.requiredRuns} runs in ${sb.requiredBalls} balls`;
      } else {
        rrrPill.classList.add('hidden');
        chaseText.classList.remove('hidden');
        chaseText.textContent = sb.resultText || 'Match completed';
      }
    } else {
      targetPill.classList.add('hidden');
      rrrPill.classList.add('hidden');
      if (sb.resultText) {
        chaseText.classList.remove('hidden');
        chaseText.textContent = sb.resultText;
      } else {
        chaseText.classList.add('hidden');
      }
    }

    // Crease players
    if (sb.striker) {
      $('striker-name').textContent = `${sb.striker.name}*`;
      $('striker-stat').textContent = `${sb.striker.runs} (${sb.striker.balls})`;
    }
    if (sb.nonStriker) {
      $('nonstriker-name').textContent = sb.nonStriker.name;
      $('nonstriker-stat').textContent = `${sb.nonStriker.runs} (${sb.nonStriker.balls})`;
    }
    if (sb.currentBowler) {
      $('bowler-name').textContent = sb.currentBowler.name;
      $('bowler-stat').textContent = `${sb.currentBowler.wickets}/${sb.currentBowler.runs} (${sb.currentBowler.overs})`;
    }

    // Current over chips
    $('over-strip-label').textContent = `OVER ${sb.displayOver || sb.currentOver || 1}`;
    $('over-runs-badge').textContent = `${sb.currentOverRuns || 0} run${sb.currentOverRuns === 1 ? '' : 's'}`;
    const chipsContainer = $('current-over-balls');
    if (Array.isArray(sb.currentOverBalls) && sb.currentOverBalls.length > 0) {
      chipsContainer.innerHTML = sb.currentOverBalls
        .map((b) => `<span class="ball-chip ${ballChipClass(b)} tabular">${escapeHtml(ballChipLabel(b))}</span>`)
        .join('');
    } else {
      chipsContainer.innerHTML = '<span class="chip-placeholder">Waiting for next delivery…</span>';
    }

    // G2 Innings summaries
    renderInningsSummaries(sb.inningsSummaries || []);

    // Prediction dropdown options
    renderPredictionOverOptions(sb);

    // Full scorecard
    renderScorecard(sb);
  }

  function renderInningsSummaries(summaries) {
    const strip = $('innings-summary-strip');
    if (!summaries || summaries.length === 0) {
      strip.classList.add('hidden');
      return;
    }
    const latest = summaries[summaries.length - 1];
    strip.classList.remove('hidden');
    strip.innerHTML = `
      <div class="summary-title">AI Innings ${latest.innings} Summary · ${escapeHtml(latest.battingTeam)}</div>
      <p class="summary-text">${escapeHtml(latest.summary)}</p>
      <ul class="summary-highlights">
        ${(latest.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
      </ul>
    `;
  }

  function renderScorecard(sb) {
    const root = $('scorecard-content');
    const cards = (sb.inningsCards || []).filter((c) => c.ballsCount > 0);
    if (cards.length === 0) {
      root.innerHTML = '<p class="empty-state">Scorecard will populate as soon as the first ball is bowled.</p>';
      return;
    }

    root.innerHTML = cards
      .map(
        (c) => `
      <div class="sc-innings">
        <div class="sc-head">
          <span>${escapeHtml(c.battingTeamName)} (${escapeHtml(c.battingTeam)})</span>
          <span class="tabular">${c.runs}/${c.wickets} (${c.overs})</span>
        </div>
        <table class="sc-table">
          <thead>
            <tr><th>Batter</th><th class="num">R</th><th class="num">B</th><th class="num">4s</th><th class="num">6s</th><th class="num">SR</th></tr>
          </thead>
          <tbody>
            ${c.battingList
              .map(
                (b) => `
              <tr>
                <td>
                  <strong>${escapeHtml(b.name)}</strong>${b.out ? '' : '*'}
                  <span class="sc-dismissal">${escapeHtml(b.dismissal)}</span>
                </td>
                <td class="num tabular"><strong>${b.runs}</strong></td>
                <td class="num tabular">${b.balls}</td>
                <td class="num tabular">${b.fours}</td>
                <td class="num tabular">${b.sixes}</td>
                <td class="num tabular">${b.strikeRate}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
        <div class="sc-extras">
          Extras: ${c.extras.total} (w ${c.extras.wides}, nb ${c.extras.noballs}, b ${c.extras.byes}, lb ${c.extras.legbyes}) · RR ${c.runRate}
        </div>
        <table class="sc-table">
          <thead>
            <tr><th>Bowler</th><th class="num">O</th><th class="num">R</th><th class="num">W</th><th class="num">Eco</th></tr>
          </thead>
          <tbody>
            ${c.bowlingList
              .map(
                (bw) => `
              <tr>
                <td><strong>${escapeHtml(bw.name)}</strong></td>
                <td class="num tabular">${bw.overs}</td>
                <td class="num tabular">${bw.runs}</td>
                <td class="num tabular"><strong>${bw.wickets}</strong></td>
                <td class="num tabular">${bw.economy}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
        ${
          c.fallOfWickets.length > 0
            ? `<div class="sc-extras"><strong>FoW:</strong> ${c.fallOfWickets
                .map((f) => `${f.wicket}-${f.score} (${escapeHtml(f.player)}, ${f.over})`)
                .join(' · ')}</div>`
            : ''
        }
      </div>`
      )
      .join('');
  }

  // --- Rendering: Ball-by-Ball Feed ---
  function upsertBall(ball, isNew = false) {
    if (!ball || typeof ball.seq !== 'number') return;
    if (ball.seq > state.lastSeq) {
      state.lastSeq = ball.seq;
      localStorage.setItem(STORAGE_KEYS.lastSeq, String(state.lastSeq));
    }
    const existed = state.ballsBySeq.has(ball.seq);
    state.ballsBySeq.set(ball.seq, { ...(state.ballsBySeq.get(ball.seq) || {}), ...ball });
    if (!existed) {
      state.ballsOrder.push(ball.seq);
      state.ballsOrder.sort((a, b) => b - a);
      if (state.ballsOrder.length > 60) {
        const dropped = state.ballsOrder.pop();
        state.ballsBySeq.delete(dropped);
      }
    }
    renderBallFeed(isNew ? ball.seq : null);
  }

  function renderBallFeed(highlightSeq = null) {
    const feed = $('ball-feed');
    if (state.ballsOrder.length === 0) {
      feed.innerHTML = '<li class="empty-state">Waiting for live deliveries…</li>';
      return;
    }
    feed.innerHTML = state.ballsOrder
      .slice(0, 35)
      .map((seq) => {
        const b = state.ballsBySeq.get(seq);
        const overLabel = `${(b.over || 1) - 1}.${b.ballInOver || 1}`;
        const commClass = b.commentary ? 'feed-comm' : 'feed-comm pending';
        const commText = b.commentary || 'Generating AI commentary…';
        return `
          <li class="feed-item ${seq === highlightSeq ? 'new-ball' : ''}" data-seq="${seq}">
            <div class="feed-badge-col">
              <span class="ball-chip ${ballChipClass(b)} tabular">${escapeHtml(ballChipLabel(b))}</span>
              <span class="feed-over tabular">${overLabel}</span>
            </div>
            <div class="feed-body">
              <div class="feed-meta">
                <span>${escapeHtml(b.bowler)} → ${escapeHtml(b.batter)}</span>
                <span class="feed-seq tabular">#${seq}</span>
              </div>
              <p class="${commClass}">${escapeHtml(commText)}</p>
            </div>
          </li>`;
      })
      .join('');
  }

  function triggerBallEffects(ball) {
    const card = document.querySelector('.scoreboard-card');
    card.classList.remove('flash-four', 'flash-six', 'flash-wicket');
    if (ball.wicket) {
      card.classList.add('flash-wicket');
      showWicketAlert(ball);
    } else if (ball.batsmanRuns === 6) {
      card.classList.add('flash-six');
    } else if (ball.batsmanRuns === 4) {
      card.classList.add('flash-four');
    }
    setTimeout(() => card.classList.remove('flash-four', 'flash-six', 'flash-wicket'), 900);
  }

  function showWicketAlert(ball) {
    const banner = $('wicket-banner');
    const text = `${ball.dismissedPlayer || ball.batter} (${ball.wicketType || 'out'}) b ${ball.bowler}!`;
    $('wicket-banner-text').textContent = text;
    banner.classList.remove('hidden');
    clearTimeout(state.wicketBannerTimer);
    state.wicketBannerTimer = setTimeout(() => banner.classList.add('hidden'), 5000);

    // Bonus: Browser Push / Notification API alert for wickets
    if (state.notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.ready) {
          navigator.serviceWorker.ready.then((reg) => {
            reg.showNotification('WICKET! Krikbuzz Live', {
              body: text,
              icon: '/icon.svg',
              tag: `wicket-${ball.seq}`,
            });
          });
        } else {
          new Notification('WICKET! Krikbuzz Live', { body: text, icon: '/icon.svg' });
        }
      } catch (_) {}
    }
  }

  // --- Predictions & Leaderboard ---
  function renderPredictionOverOptions(sb) {
    const select = $('predict-over-select');
    const prevValue = select.value;
    const openOvers = sb.openOvers || [];

    if (openOvers.length === 0) {
      select.innerHTML = '<option value="">No open overs right now</option>';
      document.querySelectorAll('.bucket-btn').forEach((btn) => (btn.disabled = true));
      return;
    }

    select.innerHTML = openOvers
      .map((o) => {
        const val = `${o.innings}:${o.over}`;
        return `<option value="${val}">Inn ${o.innings} · Over ${o.over}</option>`;
      })
      .join('');

    if (prevValue && openOvers.some((o) => `${o.innings}:${o.over}` === prevValue)) {
      select.value = prevValue;
    }
    document.querySelectorAll('.bucket-btn').forEach((btn) => (btn.disabled = !state.user));
  }

  function renderMyPredictions() {
    const list = $('my-preds-list');
    if (!state.user) {
      list.innerHTML = '<li class="empty-state-sm">Sign in to track your over predictions.</li>';
      return;
    }
    if (state.myPredictions.length === 0) {
      list.innerHTML = '<li class="empty-state-sm">No predictions submitted in this cycle yet.</li>';
      return;
    }
    list.innerHTML = state.myPredictions
      .slice()
      .reverse()
      .map((p) => {
        let chip = '<span class="pts-chip pts-wait">Pending</span>';
        if (p.scored) {
          const cls = p.pointsAwarded === 10 ? 'pts-10' : p.pointsAwarded === 3 ? 'pts-3' : 'pts-0';
          chip = `<span class="pts-chip ${cls} tabular">+${p.pointsAwarded} pts (${p.actualRuns}r)</span>`;
        }
        return `
          <li class="pred-row">
            <span>Inn ${p.innings} · Ov ${p.over} → <strong>${escapeHtml(p.bucket)}</strong></span>
            ${chip}
          </li>`;
      })
      .join('');
  }

  function renderLeaderboard(board) {
    state.leaderboard = board || [];
    const list = $('leaderboard-list');
    if (state.leaderboard.length === 0) {
      list.innerHTML = '<li class="empty-state-sm">No points scored yet. Be the first to predict!</li>';
      return;
    }
    list.innerHTML = state.leaderboard
      .slice(0, 15)
      .map(
        (row) => `
        <li class="lb-row">
          <div class="lb-left">
            <span class="lb-rank rank-${row.rank} tabular">${row.rank}</span>
            <span class="lb-name">${escapeHtml(row.name)}</span>
          </div>
          <span class="lb-points tabular">${row.points} pts</span>
        </li>`
      )
      .join('');
  }

  async function refreshMyPredictions() {
    if (!state.user || !state.token) {
      state.myPredictions = [];
      renderMyPredictions();
      return;
    }
    try {
      const data = await api(`/api/matches/${MATCH_ID}/predictions/me`);
      state.myPredictions = data.predictions || [];
      renderMyPredictions();
    } catch (_) {}
  }

  async function refreshLeaderboard() {
    try {
      const data = await api(`/api/matches/${MATCH_ID}/leaderboard`);
      renderLeaderboard(data.leaderboard || []);
    } catch (_) {}
  }

  // --- Chat ---
  function renderChat() {
    const list = $('chat-list');
    if (state.chatMessages.length === 0) {
      list.innerHTML = '<li class="empty-state-sm">No messages yet. Say hi to fellow fans!</li>';
      return;
    }
    list.innerHTML = state.chatMessages
      .slice(-50)
      .map((m) => {
        const time = m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        return `
          <li class="chat-msg">
            <div class="chat-msg-head">
              <span class="chat-author">${escapeHtml(m.userName)}${m.userRole === 'admin' ? ' ★' : ''}</span>
              <span class="chat-time tabular">${time}</span>
            </div>
            <div class="chat-text">${escapeHtml(m.text)}</div>
          </li>`;
      })
      .join('');
    list.scrollTop = list.scrollHeight;
  }

  function appendChatMessage(msg) {
    if (!msg || state.chatMessages.some((m) => m.id === msg.id)) return;
    state.chatMessages.push(msg);
    renderChat();
  }

  // --- Ask the Match ---
  function appendAskBubble(question, result) {
    const thread = $('ask-thread');
    const welcome = thread.querySelector('.ask-welcome');
    if (welcome) welcome.remove();

    const qEl = document.createElement('div');
    qEl.className = 'qa-bubble qa-q';
    qEl.textContent = question;
    thread.appendChild(qEl);

    const aEl = document.createElement('div');
    aEl.className = `qa-bubble qa-a ${result.refused ? 'refused' : ''}`;
    aEl.innerHTML = `
      <div>${escapeHtml(result.answer)}</div>
      <span class="qa-tag">${result.refused ? 'Refused · Not in match data' : 'Grounded in live DB'}</span>
    `;
    thread.appendChild(aEl);
    thread.scrollTop = thread.scrollHeight;
  }

  // --- Auth UI ---
  function renderAuthState() {
    const signedIn = Boolean(state.user && state.token);
    $('auth-open-btn').classList.toggle('hidden', signedIn);
    $('user-chip').classList.toggle('hidden', !signedIn);
    $('predict-signin-prompt').classList.toggle('hidden', signedIn);
    $('chat-input').placeholder = signedIn ? 'Type a message…' : 'Sign in to join the chat…';
    $('admin-bar').classList.toggle('hidden', !(signedIn && state.user.role === 'admin'));

    if (signedIn) {
      $('user-avatar').textContent = (state.user.name || 'F').charAt(0).toUpperCase();
      $('user-name').textContent = state.user.name || state.user.email;
      $('user-role-badge').classList.toggle('hidden', state.user.role !== 'admin');
    }

    if (state.scoreboard) renderPredictionOverOptions(state.scoreboard);
    renderMyPredictions();
  }

  function openAuthModal(mode = 'login') {
    state.authMode = mode;
    $('auth-error').classList.add('hidden');
    $('auth-modal').classList.remove('hidden');
    document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
      const active = btn.dataset.authMode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    $('auth-name-field').classList.toggle('hidden', mode !== 'signup');
    $('auth-name').required = mode === 'signup';
    $('auth-submit-btn').textContent = mode === 'signup' ? 'Create account' : 'Log in';
    $('auth-email').focus();
  }

  function closeAuthModal() {
    $('auth-modal').classList.add('hidden');
  }

  // --- WebSocket Connection with Replay ---
  function connectWs() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    clearTimeout(state.reconnectTimer);

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`;
    const sinceParam = state.lastSeq > 0 ? `&since=${state.lastSeq}` : '';
    const url = `${wsBase}/ws?matchId=${encodeURIComponent(MATCH_ID)}${sinceParam}`;

    setConnState('connecting', state.reconnectAttempts > 0 ? 'Replaying…' : 'Connecting');

    const ws = new WebSocket(url);
    state.ws = ws;

    ws.addEventListener('open', () => {
      state.reconnectAttempts = 0;
      setConnState('live', 'LIVE');
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }

      if (msg.type === 'ball') {
        upsertBall(msg, true);
        if (msg.scoreboard) renderScoreboard(msg.scoreboard);
        if (msg.overComplete) refreshMyPredictions();
        triggerBallEffects(msg);
      } else if (msg.type === 'commentary') {
        const existing = state.ballsBySeq.get(msg.seq);
        if (existing) {
          existing.commentary = msg.commentary;
          renderBallFeed();
        }
      } else if (msg.type === 'sync') {
        if (msg.scoreboard) {
          renderScoreboard(msg.scoreboard);
          if (state.ballsOrder.length === 0 && Array.isArray(msg.scoreboard.recentBalls)) {
            msg.scoreboard.recentBalls.forEach((b) => upsertBall(b, false));
          }
        }
        if (Array.isArray(msg.leaderboard)) renderLeaderboard(msg.leaderboard);
        if (msg.replayedCount > 0) {
          showToast(`Caught up! Replayed ${msg.replayedCount} missed ball${msg.replayedCount === 1 ? '' : 's'}.`);
        }
        setConnState('live', 'LIVE');
      } else if (msg.type === 'chat' && msg.message) {
        appendChatMessage(msg.message);
      } else if (msg.type === 'leaderboard') {
        if (Array.isArray(msg.leaderboard)) renderLeaderboard(msg.leaderboard);
        refreshMyPredictions();
      } else if (msg.type === 'innings_summary' && msg.summary && state.scoreboard) {
        const list = state.scoreboard.inningsSummaries || [];
        const filtered = list.filter((s) => s.innings !== msg.summary.innings);
        filtered.push(msg.summary);
        filtered.sort((a, b) => a.innings - b.innings);
        state.scoreboard.inningsSummaries = filtered;
        renderInningsSummaries(filtered);
        showToast(`Innings ${msg.summary.innings} AI Summary ready!`);
      } else if (msg.type === 'simulator_state' && state.scoreboard) {
        state.scoreboard.simulatorPaused = msg.paused;
        renderScoreboard(state.scoreboard);
      }
    });

    ws.addEventListener('close', () => {
      state.ws = null;
      setConnState('offline', 'Offline');
      scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      ws.close();
    });
  }

  function scheduleReconnect() {
    clearTimeout(state.reconnectTimer);
    const delay = Math.min(8000, 1000 * Math.pow(1.6, state.reconnectAttempts++));
    state.reconnectTimer = setTimeout(connectWs, delay);
  }

  // --- Initial Data Bootstrap ---
  async function loadInitialData() {
    // Render cached scorecard immediately for instant/offline UX
    if (state.scoreboard) renderScoreboard(state.scoreboard);

    try {
      const health = await api('/api/health');
      if (health.aiProvider) {
        $('ai-provider-badge').textContent =
          health.aiProvider === 'deterministic-grounded'
            ? 'Grounded AI'
            : `${health.aiProvider.toUpperCase()} + Guard`;
      }
    } catch (_) {}

    if (state.token) {
      try {
        const me = await api('/api/auth/me');
        state.user = me.user;
        localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(me.user));
      } catch (err) {
        if (err.status === 401) {
          state.token = null;
          state.user = null;
          localStorage.removeItem(STORAGE_KEYS.token);
          localStorage.removeItem(STORAGE_KEYS.user);
        }
      }
    }
    renderAuthState();

    try {
      const [matchRes, lbRes, chatRes] = await Promise.all([
        api(`/api/matches/${MATCH_ID}`),
        api(`/api/matches/${MATCH_ID}/leaderboard`),
        api(`/api/matches/${MATCH_ID}/chat`),
      ]);
      if (matchRes.scoreboard) {
        renderScoreboard(matchRes.scoreboard);
        (matchRes.scoreboard.recentBalls || []).forEach((b) => upsertBall(b, false));
      }
      renderLeaderboard(lbRes.leaderboard || []);
      state.chatMessages = chatRes.messages || [];
      renderChat();
    } catch (_) {
      setConnState('offline', 'Offline');
    }

    await refreshMyPredictions();
    connectWs();
  }

  // --- Event Binding ---
  function bindEvents() {
    // Mobile tabs
    document.querySelectorAll('.mobile-nav .nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.mobile-nav .nav-tab').forEach((t) => {
          const active = t.dataset.tab === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.tab-panel').forEach((panel) => {
          panel.classList.toggle('active', panel.dataset.tab === tab);
        });
      });
    });

    // Feed / Scorecard toggle
    document.querySelectorAll('[data-subview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.subview;
        document.querySelectorAll('[data-subview]').forEach((b) => {
          const active = b.dataset.subview === view;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        $('subview-balls').classList.toggle('hidden', view !== 'balls');
        $('subview-scorecard').classList.toggle('hidden', view !== 'scorecard');
      });
    });

    // Auth modal
    $('auth-open-btn').addEventListener('click', () => openAuthModal('login'));
    $('auth-close-btn').addEventListener('click', closeAuthModal);
    $('auth-modal').addEventListener('click', (e) => {
      if (e.target === $('auth-modal')) closeAuthModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('auth-modal').classList.contains('hidden')) {
        closeAuthModal();
      }
    });

    document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
      btn.addEventListener('click', () => openAuthModal(btn.dataset.authMode));
    });

    $('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('auth-error');
      errEl.classList.add('hidden');
      const email = $('auth-email').value.trim();
      const password = $('auth-password').value;
      const name = $('auth-name').value.trim();

      try {
        const endpoint = state.authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
        const payload = state.authMode === 'signup' ? { email, password, name } : { email, password };
        const data = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
        state.token = data.token;
        state.user = data.user;
        localStorage.setItem(STORAGE_KEYS.token, data.token);
        localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(data.user));
        closeAuthModal();
        renderAuthState();
        refreshMyPredictions();
        showToast(`Welcome, ${data.user.name}!`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    $('logout-btn').addEventListener('click', () => {
      state.token = null;
      state.user = null;
      localStorage.removeItem(STORAGE_KEYS.token);
      localStorage.removeItem(STORAGE_KEYS.user);
      renderAuthState();
      refreshMyPredictions();
      showToast('Signed out.');
    });

    // Predictions submit
    document.querySelectorAll('.bucket-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.user) {
          openAuthModal('login');
          return;
        }
        const val = $('predict-over-select').value;
        const feedback = $('predict-feedback');
        if (!val) return;
        const [innings, over] = val.split(':').map((n) => Number.parseInt(n, 10));
        const bucket = btn.dataset.bucket;

        try {
          await api(`/api/matches/${MATCH_ID}/predictions`, {
            method: 'POST',
            body: JSON.stringify({ innings, over, bucket }),
          });
          feedback.textContent = `Locked in: Inn ${innings} Over ${over} → ${bucket} runs!`;
          feedback.className = 'predict-feedback ok';
          feedback.classList.remove('hidden');
          refreshMyPredictions();
          refreshLeaderboard();
        } catch (err) {
          feedback.textContent = err.message;
          feedback.className = 'predict-feedback err';
          feedback.classList.remove('hidden');
        }
      });
    });

    // Chat submit
    $('chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('chat-error');
      errEl.classList.add('hidden');
      if (!state.user) {
        openAuthModal('login');
        return;
      }
      const input = $('chat-input');
      const text = input.value.trim();
      if (!text) return;

      try {
        const res = await api(`/api/matches/${MATCH_ID}/chat`, {
          method: 'POST',
          body: JSON.stringify({ text }),
        });
        input.value = '';
        if (res.message) appendChatMessage(res.message);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    // Ask the Match
    async function submitAsk(questionText) {
      const q = questionText.trim();
      if (!q) return;
      const submitBtn = $('ask-submit-btn');
      submitBtn.disabled = true;
      try {
        const res = await api(`/api/matches/${MATCH_ID}/ask`, {
          method: 'POST',
          body: JSON.stringify({ question: q }),
        });
        appendAskBubble(q, res);
        $('ask-input').value = '';
      } catch (err) {
        showToast(err.message, 'err');
      } finally {
        submitBtn.disabled = false;
      }
    }

    $('ask-form').addEventListener('submit', (e) => {
      e.preventDefault();
      submitAsk($('ask-input').value);
    });

    document.querySelectorAll('.prompt-chip').forEach((chip) => {
      chip.addEventListener('click', () => submitAsk(chip.dataset.q));
    });

    // Bonus: Voice "Ask the match" (Web Speech API)
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const voiceBtn = $('voice-ask-btn');
    if (!SpeechRecognition) {
      voiceBtn.title = 'Voice input not supported in this browser';
      voiceBtn.style.opacity = '0.45';
    }
    voiceBtn.addEventListener('click', () => {
      if (!SpeechRecognition) {
        showToast('Voice input is not supported in this browser.', 'err');
        return;
      }
      if (state.recognition) {
        state.recognition.stop();
        return;
      }
      const rec = new SpeechRecognition();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      state.recognition = rec;
      voiceBtn.classList.add('listening');

      rec.addEventListener('result', (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          $('ask-input').value = transcript;
          submitAsk(transcript);
        }
      });
      rec.addEventListener('error', () => {
        showToast('Could not capture voice. Try again.', 'err');
      });
      rec.addEventListener('end', () => {
        state.recognition = null;
        voiceBtn.classList.remove('listening');
      });
      rec.start();
    });

    // Bonus: Wicket Push Notification toggle
    const notifyBtn = $('notify-btn');
    notifyBtn.setAttribute('aria-pressed', String(state.notificationsEnabled));
    notifyBtn.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        showToast('Browser notifications are not supported.', 'err');
        return;
      }
      if (state.notificationsEnabled) {
        state.notificationsEnabled = false;
        localStorage.setItem(STORAGE_KEYS.notifications, 'false');
        notifyBtn.setAttribute('aria-pressed', 'false');
        showToast('Wicket alerts muted.');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        state.notificationsEnabled = true;
        localStorage.setItem(STORAGE_KEYS.notifications, 'true');
        notifyBtn.setAttribute('aria-pressed', 'true');
        showToast('Wicket notifications enabled!');
      } else {
        showToast('Notification permission denied.', 'err');
      }
    });

    // Admin simulator buttons
    document.querySelectorAll('[data-sim]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.sim;
        const body =
          action === '4'
            ? { runs: 4 }
            : action === '6'
            ? { runs: 6 }
            : action === 'wicket'
            ? { wicket: true }
            : action === 'wide'
            ? { extraType: 'wide' }
            : { count: 1 };
        try {
          await api(`/api/matches/${MATCH_ID}/simulate`, {
            method: 'POST',
            body: JSON.stringify(body),
          });
        } catch (err) {
          showToast(err.message, 'err');
        }
      });
    });

    $('sim-pause-btn').addEventListener('click', async () => {
      const nextPaused = !(state.scoreboard && state.scoreboard.simulatorPaused);
      try {
        await api(`/api/matches/${MATCH_ID}/simulate`, {
          method: 'POST',
          body: JSON.stringify({ paused: nextPaused }),
        });
        showToast(nextPaused ? 'Simulator paused.' : 'Simulator resumed.');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });

    // Network online/offline listeners
    window.addEventListener('online', () => {
      showToast('Back online — replaying missed balls…');
      connectWs();
    });
    window.addEventListener('offline', () => {
      setConnState('offline', 'Offline');
    });
  }

  // Register PWA Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  function applyTheme(next) {
    const mode = next === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = mode;
    try { localStorage.setItem('krikbuzz_theme', mode); } catch {}
    const moon = $('theme-icon-moon');
    const sun = $('theme-icon-sun');
    if (moon && sun) {
      moon.classList.toggle('hidden', mode === 'dark');
      sun.classList.toggle('hidden', mode !== 'dark');
    }
  }

  function initThemeToggle() {
    let saved = 'light';
    try { saved = localStorage.getItem('krikbuzz_theme') || 'light'; } catch {}
    applyTheme(saved);
    const btn = $('theme-toggle-btn');
    if (btn) {
      btn.addEventListener('click', () => {
        const curr = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
        applyTheme(curr === 'dark' ? 'light' : 'dark');
      });
    }
  }

  initThemeToggle();
  bindEvents();
  loadInitialData();
})();
