'use strict';

const config = require('./config');

let runtimeOverrides = null;

function setAiConfig(overrides) {
  runtimeOverrides = overrides ? { ...overrides } : null;
}

function getAiConfig() {
  return runtimeOverrides ? { ...config, ...runtimeOverrides } : config;
}

// --- Provider detection ---
function getActiveProvider() {
  const cfg = getAiConfig();
  if (cfg.geminiApiKey) return { name: 'gemini', model: cfg.geminiModel };
  if (cfg.groqApiKey) return { name: 'groq', model: cfg.groqModel };
  if (cfg.openrouterApiKey) return { name: 'openrouter', model: cfg.openrouterModel };
  return null;
}

async function callLLM(systemPrompt, userPrompt, { temperature = 0.2, maxTokens = 200 } = {}) {
  const cfg = getAiConfig();
  const provider = getActiveProvider();
  if (!provider) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.llmTimeoutMs);

  try {
    if (provider.name === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        provider.model
      )}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpoint =
      provider.name === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
    const apiKey =
      provider.name === 'groq' ? cfg.groqApiKey : cfg.openrouterApiKey;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: provider.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// --- Grounding guard: extract all numbers from a text and verify each exists in the facts snapshot ---
function collectAllowedNumbers(value, set = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    set.add(String(value));
    set.add(value.toFixed(1));
    set.add(value.toFixed(2));
    return set;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        set.add(m);
        set.add(String(Number(m)));
      }
    }
    return set;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowedNumbers(item, set);
    return set;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectAllowedNumbers(v, set);
  }
  return set;
}

function verifyGroundedNumbers(answerText, facts) {
  const allowed = collectAllowedNumbers(facts);
  // Common structural constants in cricket prose (overs=6 balls, 1st/2nd innings, 4/6 boundaries)
  for (const c of ['0', '1', '2', '3', '4', '5', '6', '10']) {
    allowed.add(c);
  }
  const nums = answerText.match(/\d+(?:\.\d+)?/g) || [];
  for (const n of nums) {
    const normalized = String(Number(n));
    if (!allowed.has(n) && !allowed.has(normalized)) {
      return { ok: false, ungroundedNumber: n };
    }
  }
  return { ok: true, ungroundedNumber: null };
}

// --- 1. Chat Moderation (M5) ---
const ABUSIVE_PATTERNS = [
  /\b(f+u+c+k+|f\*ck|fuk|fcuk|sh+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|b+a+s+t+a+r+d+|d+i+c+k+|c+u+n+t+|w+h+o+r+e+|s+l+u+t+|m+o+t+h+e+r+f+u+c+k+e*r*|n+i+g+g+e*r+|f+a+g+g*o*t*)\b/i,
  /\b(idiot|moron|stupid\s+(?:fan|loser|player|team|fool)|loser|trash|scum|garbage\s+human|worthless|pathetic\s+idiot)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|hope\s+you\s+die|i\s+will\s+kill|beat\s+you\s+up|stab\s+you|shoot\s+you|die\s+in\s+a\s+fire)\b/i,
  /\b(hate\s+you|shut\s+up\s+(?:idiot|moron|fool)|you\s+suck\s+(?:hard|badly)?|bhenchod|madarchod|chutiya|mc\s*bc|harami|kamina)\b/i,
  /\b(spam\s+spam|free\s+crypto|click\s+here\s+to\s+win\s+\$|guaranteed\s+fix|match\s+is\s+fixed\s+dm\s+me)\b/i,
];

function normalizeForModeration(text) {
  return text
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/\*/g, '')
    .replace(/([a-z])\1{2,}/g, '$1$1');
}

async function moderateChatMessage(text) {
  if (!text || !text.trim()) {
    return { allowed: false, reason: 'Message cannot be empty.' };
  }
  const normalized = normalizeForModeration(text);
  for (const regex of ABUSIVE_PATTERNS) {
    if (regex.test(text) || regex.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation: abusive, hateful, or harassing language is not allowed.',
        layer: 'local-guard',
      };
    }
  }

  // Optional LLM secondary moderation check for nuanced abuse
  if (getActiveProvider()) {
    const verdict = await callLLM(
      'You are a strict live cricket chat moderator. Reply ONLY with "ALLOW" or "BLOCK: <short reason>". Block insults, harassment, hate speech, threats, profanity, slurs, or match-fixing spam. Allow normal sports banter like "what a shot", "bad ball", "come on India", "oh no wicket".',
      `Message: ${JSON.stringify(text)}`,
      { temperature: 0, maxTokens: 30 }
    );
    if (verdict && /^BLOCK\b/i.test(verdict)) {
      const reason = verdict.replace(/^BLOCK\s*:?\s*/i, '').trim() || 'Inappropriate content detected.';
      return {
        allowed: false,
        reason: `Message blocked by AI moderation: ${reason}`,
        layer: 'llm-moderator',
      };
    }
  }

  return { allowed: true, reason: null };
}

// --- 2. Grounded Ball Commentary (M6a - NEVER blocks live feed) ---
function pickVariant(variants, seed) {
  return variants[Math.abs(seed) % variants.length];
}

function buildDeterministicCommentary(ball, scoreAfter) {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  const scoreStr = scoreAfter ? `${scoreAfter.battingTeam} ${scoreAfter.runs}/${scoreAfter.wickets}` : `${ball.battingTeam}`;

  if (ball.wicket) {
    const dismissed = ball.dismissedPlayer || ball.batter;
    const how = ball.wicketType || 'caught';
    return pickVariant(
      [
        `WICKET! ${overLabel} ${ball.bowler} removes ${dismissed} (${how})! ${scoreStr}.`,
        `OUT! Big breakthrough by ${ball.bowler} — ${dismissed} departs ${how}! ${scoreStr}.`,
        `STRIKE! ${ball.bowler} gets ${dismissed} (${how}), momentum swings! ${scoreStr}.`,
      ],
      ball.seq
    );
  }

  if (ball.extraType === 'wide') {
    return `${overLabel} Wide from ${ball.bowler} — ${ball.extraRuns} extra run${ball.extraRuns === 1 ? '' : 's'} added. ${scoreStr}.`;
  }
  if (ball.extraType === 'noball') {
    return ball.batsmanRuns >= 4
      ? `${overLabel} No-ball hammered by ${ball.batter} for ${ball.batsmanRuns} off ${ball.bowler}! Total ${ball.runs} runs on the delivery.`
      : `${overLabel} No-ball by ${ball.bowler}, ${ball.runs} run${ball.runs === 1 ? '' : 's'} conceded. Free hit energy!`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${overLabel} ${ball.bowler} to ${ball.batter} — ${ball.runs} ${ball.extraType}${ball.runs === 1 ? '' : 's'} taken. ${scoreStr}.`;
  }

  if (ball.batsmanRuns === 6) {
    return pickVariant(
      [
        `SIX! ${overLabel} ${ball.batter} launches ${ball.bowler} into the stands! ${scoreStr}.`,
        `MASSIVE! ${overLabel} Clean strike by ${ball.batter} off ${ball.bowler} for 6! ${scoreStr}.`,
        `MAXIMUM! ${overLabel} ${ball.batter} clears the ropes off ${ball.bowler}! ${scoreStr}.`,
      ],
      ball.seq
    );
  }
  if (ball.batsmanRuns === 4) {
    return pickVariant(
      [
        `FOUR! ${overLabel} ${ball.batter} pierces the gap off ${ball.bowler}! ${scoreStr}.`,
        `BOUNDARY! ${overLabel} Crisp timing from ${ball.batter} against ${ball.bowler} for 4.`,
        `CRACKING FOUR! ${overLabel} ${ball.batter} finds the rope off ${ball.bowler}. ${scoreStr}.`,
      ],
      ball.seq
    );
  }
  if (ball.batsmanRuns === 0) {
    return pickVariant(
      [
        `${overLabel} Dot ball! ${ball.bowler} keeps ${ball.batter} quiet.`,
        `${overLabel} Tight line from ${ball.bowler}, no run for ${ball.batter}.`,
        `${overLabel} Good discipline by ${ball.bowler}, ${ball.batter} defends solidly.`,
      ],
      ball.seq
    );
  }
  return pickVariant(
    [
      `${overLabel} ${ball.batter} nudges ${ball.bowler} for ${ball.batsmanRuns} run${ball.batsmanRuns === 1 ? '' : 's'}.`,
      `${overLabel} Smart rotation — ${ball.batter} takes ${ball.batsmanRuns} off ${ball.bowler}.`,
      `${overLabel} ${ball.bowler} to ${ball.batter}, ${ball.batsmanRuns} run${ball.batsmanRuns === 1 ? '' : 's'} collected.`,
    ],
    ball.seq
  );
}

async function generateBallCommentary(ball, scoreAfter) {
  const fallback = buildDeterministicCommentary(ball, scoreAfter);
  if (!getActiveProvider()) return fallback;

  const facts = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    batsmanRuns: ball.batsmanRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    wicket: ball.wicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    score: scoreAfter ? `${scoreAfter.battingTeam} ${scoreAfter.runs}/${scoreAfter.wickets}` : undefined,
  };

  const llmText = await callLLM(
    'You are a crisp live cricket commentator. Write EXACTLY ONE lively line (max 18 words) using ONLY the facts provided. Do NOT invent stadium details, shots not listed, player history, or numbers.',
    JSON.stringify(facts),
    { temperature: 0.4, maxTokens: 50 }
  );

  if (!llmText) return fallback;
  const cleaned = llmText.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  const guard = verifyGroundedNumbers(cleaned, facts);
  if (!guard.ok || cleaned.length > 180) {
    return fallback;
  }
  return cleaned;
}

// --- 3. Grounded "Ask the match" (M6b) ---
const UNANSWERABLE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind|cloud|sunset|pitch\s+moisture|dew)\b/i,
  /\b(attendance|crowd|spectators|tickets?|price|revenue|salary|contract|net\s+worth|sponsor)\b/i,
  /\b(umpire|referee|coach|owner|commentator|broadcast|channel|tv|stream)\b/i,
  /\b(injur|hamstring|fitness|doctor|hospital|age|birthday|wife|family|height|weight)\b/i,
  /\b(tomorrow|next\s+match|next\s+series|world\s+cup\s+winner|who\s+will\s+win|predict\s+the\s+winner|betting|odds)\b/i,
  /\b(prime\s+minister|president|capital\s+of|recipe|code|python|javascript|math|movie|song|stock|bitcoin|crypto)\b/i,
  /\b(last\s+year|202\d|career\s+runs|career\s+wickets|test\s+average|odi\s+average|ipl\s+trophy|all[\s-]time)\b/i,
];

function answerDeterministic(question, facts) {
  const q = (question || '').trim().toLowerCase();
  if (!q) {
    return {
      answer: 'Please ask a question about this live match — for example, "Who is the top scorer?" or "What is the current run rate?"',
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Explicit refusal for topics not stored in match ball data
  for (const pat of UNANSWERABLE_PATTERNS) {
    if (pat.test(q)) {
      return {
        answer:
          "I can't answer that from the stored match data. I only have live ball-by-ball statistics, scores, batting/bowling figures, overs, extras, and wickets for this match.",
        grounded: true,
        refused: true,
        source: 'grounding-guard',
      };
    }
  }

  const hasAnyBalls = facts.inningsSummaries.some((s) => s.runs > 0 || s.wickets > 0 || s.overs !== '0.0');
  if (!hasAnyBalls) {
    return {
      answer: 'No deliveries have been bowled yet in the current match cycle, so I do not have player or score stats yet.',
      grounded: true,
      refused: true,
      source: 'deterministic',
    };
  }

  // Top scorer / most runs
  if (/(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*run|best\s*bat)/.test(q)) {
    const t = facts.topScorer;
    if (!t) {
      return { answer: 'No batting figures are recorded yet.', grounded: true, refused: true, source: 'deterministic' };
    }
    return {
      answer: `The top scorer so far is ${t.name} (${t.team}) with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'} (SR ${t.strikeRate}, ${t.fours} fours, ${t.sixes} sixes).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Top wicket taker / best bowler
  if (/(top\s*wicket|most\s*wickets|leading\s*wicket|highest\s*wicket|best\s*bowl)/.test(q)) {
    const bw = facts.topWicketTaker;
    if (!bw) {
      return { answer: 'No wickets have fallen yet in the current match cycle.', grounded: true, refused: false, source: 'deterministic' };
    }
    return {
      answer: `The top wicket-taker so far is ${bw.name} (${bw.team}) with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs (economy ${bw.economy}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Sixes / fours / boundaries
  if (/(most\s*six|highest\s*six)/.test(q)) {
    const ms = facts.mostSixes;
    if (!ms) {
      return { answer: 'No sixes have been hit yet in this match cycle.', grounded: true, refused: false, source: 'deterministic' };
    }
    return {
      answer: `${ms.name} (${ms.team}) has hit the most sixes with ${ms.sixes}. Total sixes in the match: ${facts.totalSixes}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }
  if (/(most\s*four|highest\s*four)/.test(q)) {
    const mf = facts.mostFours;
    if (!mf) {
      return { answer: 'No fours have been hit yet in this match cycle.', grounded: true, refused: false, source: 'deterministic' };
    }
    return {
      answer: `${mf.name} (${mf.team}) has hit the most fours with ${mf.fours}. Total fours in the match: ${facts.totalFours}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }
  if (/(how\s+many\s+six|total\s+six|sixes)/.test(q)) {
    return {
      answer: `There have been ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'} in the match so far (${facts.activeInningsSixes} in the current innings).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }
  if (/(how\s+many\s+four|total\s+four|fours|boundar)/.test(q)) {
    return {
      answer: `There have been ${facts.totalFours} four${facts.totalFours === 1 ? '' : 's'} and ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'} in the match so far.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Target / required rate / chase
  if (/(target|need|required|rrr|chase)/.test(q)) {
    if (facts.target === null) {
      return {
        answer: `The first innings is still underway (${facts.battingTeam} ${facts.score} in ${facts.overs} overs), so no target has been set yet.`,
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
    if (facts.resultText) {
      return {
        answer: `Match complete: ${facts.resultText}. Target was ${facts.target}.`,
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
    return {
      answer: `Target is ${facts.target}. ${facts.battingTeam} need ${facts.requiredRuns} more run${facts.requiredRuns === 1 ? '' : 's'} from ${facts.requiredBalls} ball${facts.requiredBalls === 1 ? '' : 's'} (required run rate ${facts.requiredRunRate}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Extras
  if (/(extra|wide|no[\s-]*ball|bye|legbye)/.test(q)) {
    const ex = facts.extras;
    return {
      answer: `${facts.battingTeam} have ${ex.total} extra${ex.total === 1 ? '' : 's'} in the current innings (wides: ${ex.wides}, no-balls: ${ex.noballs}, byes: ${ex.byes}, leg-byes: ${ex.legbyes}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Run rate
  if (/(run\s*rate|crr|scoring\s*rate)/.test(q)) {
    let ans = `${facts.battingTeam}'s current run rate is ${facts.runRate} (${facts.score} in ${facts.overs} overs).`;
    if (facts.requiredRunRate) {
      ans += ` Required run rate is ${facts.requiredRunRate}.`;
    }
    return { answer: ans, grounded: true, refused: false, source: 'deterministic' };
  }

  // Specific over lookup ("over 2", "2nd over")
  const overMatch = q.match(/over\s*(\d+)|(\d+)(?:st|nd|rd|th)\s*over/);
  if (overMatch) {
    const overNum = Number.parseInt(overMatch[1] || overMatch[2], 10);
    const activeInn = facts.inningsSummaries[facts.currentInnings - 1];
    const ov = activeInn?.overTotals?.find((o) => o.over === overNum);
    if (!ov) {
      return {
        answer: `Over ${overNum} has not started yet in innings ${facts.currentInnings}.`,
        grounded: true,
        refused: true,
        source: 'deterministic',
      };
    }
    return {
      answer: `In innings ${facts.currentInnings} (${activeInn.battingTeam}), over ${overNum} produced ${ov.runs} run${ov.runs === 1 ? '' : 's'} and ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'} (${ov.complete ? 'completed' : 'in progress'}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Last ball
  if (/(last\s*ball|previous\s*ball|latest\s*ball|what\s*just\s*happened)/.test(q)) {
    const lb = facts.lastBall;
    if (!lb) {
      return { answer: 'No ball has been bowled yet.', grounded: true, refused: true, source: 'deterministic' };
    }
    return {
      answer:
        lb.commentary ||
        `Ball #${lb.seq} (${lb.over - 1}.${lb.ballInOver}): ${lb.bowler} to ${lb.batter} — ${lb.runs} run${lb.runs === 1 ? '' : 's'}${lb.wicket ? `, WICKET (${lb.wicketType})` : ''}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Fall of wickets
  if (/(fall\s*of\s*wicket|who\s*got\s*out|wickets?\s*fallen|dismissed)/.test(q)) {
    const activeInn = facts.inningsSummaries[facts.currentInnings - 1];
    if (!activeInn || activeInn.fallOfWickets.length === 0) {
      return { answer: `No wickets have fallen yet in ${facts.battingTeam}'s innings.`, grounded: true, refused: false, source: 'deterministic' };
    }
    const list = activeInn.fallOfWickets
      .map((f) => `${f.wicket}-${f.score} (${f.player}, ${f.over})`)
      .join(', ');
    return {
      answer: `Fall of wickets for ${activeInn.battingTeam}: ${list}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Current batters / bowler
  if (/(who\s+is\s+batting|current\s+batter|at\s+the\s+crease|striker|on\s+strike)/.test(q)) {
    return {
      answer: `At the crease for ${facts.battingTeam}: ${facts.striker.name}* (${facts.striker.runs} off ${facts.striker.balls}) and ${facts.nonStriker.name} (${facts.nonStriker.runs} off ${facts.nonStriker.balls}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }
  if (/(who\s+is\s+bowling|current\s+bowler)/.test(q)) {
    const bw = facts.currentBowler;
    return {
      answer: `Current bowler: ${bw.name} (${facts.bowlingTeam}) with figures ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  // Score / match summary / status
  if (/(score|status|winning|summary|overs?|how\s+many\s+runs|how\s+many\s+wickets)/.test(q)) {
    let ans = `${facts.battingTeam} are ${facts.score} after ${facts.overs} overs (CRR ${facts.runRate}).`;
    if (facts.resultText) ans = `Result: ${facts.resultText}. ${facts.inningsSummaries.map((s) => `${s.battingTeam} ${s.runs}/${s.wickets} (${s.overs})`).join(' vs ')}.`;
    else if (facts.target !== null) ans += ` Target ${facts.target}, need ${facts.requiredRuns} off ${facts.requiredBalls} balls.`;
    return { answer: ans, grounded: true, refused: false, source: 'deterministic' };
  }

  // Venue / format
  if (/(venue|stadium|where|ground)/.test(q)) {
    return { answer: `Match venue: ${facts.venue} (${facts.format}, ${facts.oversPerInnings} overs per innings).`, grounded: true, refused: false, source: 'deterministic' };
  }

  // Check if user asked about a specific player in the match
  for (const b of facts.batters) {
    const last = b.name.split(' ').pop().toLowerCase();
    if (q.includes(b.name.toLowerCase()) || (last.length >= 4 && q.includes(last))) {
      return {
        answer: `${b.name} (${b.team}): ${b.runs} run${b.runs === 1 ? '' : 's'} off ${b.balls} ball${b.balls === 1 ? '' : 's'} (SR ${b.strikeRate}, ${b.fours}x4, ${b.sixes}x6, ${b.dismissal}).`,
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
  }
  for (const bw of facts.bowlers) {
    const last = bw.name.split(' ').pop().toLowerCase();
    if (q.includes(bw.name.toLowerCase()) || (last.length >= 4 && q.includes(last))) {
      return {
        answer: `${bw.name} (${bw.team}) bowling: ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}, ${bw.dots} dots).`,
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
  }

  // Default honest refusal so we never guess or hallucinate!
  return {
    answer:
      "I can't verify that from the stored match data. Try asking about the score, run rate, top scorer, top wicket-taker, boundaries, extras, last ball, fall of wickets, target, or a player currently in the match.",
    grounded: true,
    refused: true,
    source: 'grounding-guard',
  };
}

async function answerMatchQuestion(question, facts) {
  const det = answerDeterministic(question, facts);

  // Always trust immediate refusal on unanswerable/off-topic queries
  if (det.refused && det.source === 'grounding-guard') {
    const q = (question || '').toLowerCase();
    if (UNANSWERABLE_PATTERNS.some((p) => p.test(q))) {
      return det;
    }
  }

  // If an LLM is configured, generate a natural grounded answer AND run the numeric verifier guard!
  if (getActiveProvider()) {
    const systemPrompt = [
      'You are Krikbuzz Live stats assistant.',
      'Answer the user question in 1-2 short sentences using ONLY the JSON match facts provided.',
      'STRICT RULES:',
      '- Never invent, estimate, or extrapolate ANY number not explicitly in the JSON.',
      '- If the question cannot be answered strictly from the JSON (e.g., weather, predictions, unlisted players, career stats, off-topic), reply EXACTLY: "REFUSE: I cannot answer that from the stored match data."',
    ].join('\n');

    const llmAnswer = await callLLM(
      systemPrompt,
      `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}`,
      { temperature: 0, maxTokens: 120 }
    );

    if (llmAnswer) {
      if (/^REFUSE\b/i.test(llmAnswer)) {
        return {
          answer:
            "I can't answer that from the stored match data. Try asking about scores, overs, run rate, top scorer, wickets, extras, or players in this match.",
          grounded: true,
          refused: true,
          source: 'llm-refused',
        };
      }
      const guard = verifyGroundedNumbers(llmAnswer, facts);
      if (guard.ok) {
        return {
          answer: llmAnswer.trim(),
          grounded: true,
          refused: false,
          source: `llm-${getActiveProvider().name}`,
        };
      }
      // Hallucinated number caught! Fall back to verified deterministic answer.
      console.warn(`[ai] Numeric grounding guard blocked ungrounded number "${guard.ungroundedNumber}"`);
    }
  }

  return det;
}

// --- 4. Innings Summary with 3 Highlights (G2) ---
function buildDeterministicInningsSummary(inningsCard) {
  const topBatter = [...inningsCard.battingList].sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls
  )[0];
  const topBowler = [...inningsCard.bowlingList].sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  )[0];
  const bestOver = [...inningsCard.overList].sort((a, b) => b.runs - a.runs)[0];

  const totalFours = inningsCard.battingList.reduce((acc, b) => acc + b.fours, 0);
  const totalSixes = inningsCard.battingList.reduce((acc, b) => acc + b.sixes, 0);

  const summary = `${inningsCard.battingTeamName} finished on ${inningsCard.runs}/${inningsCard.wickets} in ${inningsCard.overs} overs (run rate ${inningsCard.runRate}).`;

  const highlights = [
    topBatter
      ? `Top knock: ${topBatter.name} smashed ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate}).`
      : `Team total: ${inningsCard.runs}/${inningsCard.wickets} from ${inningsCard.overs} overs.`,
    topBowler && topBowler.wickets > 0
      ? `Key spell: ${topBowler.name} took ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs (econ ${topBowler.economy}).`
      : `Bowling discipline: ${inningsCard.extras.total} extras conceded across ${inningsCard.overs} overs.`,
    bestOver
      ? `Biggest over: Over ${bestOver.over} yielded ${bestOver.runs} runs (${totalFours} fours & ${totalSixes} sixes in the innings).`
      : `Boundary count: ${totalFours} fours and ${totalSixes} sixes recorded.`,
  ];

  return { summary, highlights };
}

async function generateInningsSummary(inningsCard) {
  const fallback = buildDeterministicInningsSummary(inningsCard);
  if (!getActiveProvider()) return fallback;

  const facts = {
    battingTeam: inningsCard.battingTeamName,
    runs: inningsCard.runs,
    wickets: inningsCard.wickets,
    overs: inningsCard.overs,
    runRate: inningsCard.runRate,
    extras: inningsCard.extras,
    batters: inningsCard.battingList.slice(0, 4),
    bowlers: inningsCard.bowlingList.slice(0, 4),
    oversBreakdown: inningsCard.overList.map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets })),
  };

  const llmResp = await callLLM(
    'Return valid JSON ONLY: {"summary":"one sentence","highlights":["h1","h2","h3"]}. Use ONLY the provided stats. Never invent numbers.',
    JSON.stringify(facts),
    { temperature: 0.2, maxTokens: 200 }
  );
  if (!llmResp) return fallback;

  try {
    const cleaned = llmResp.replace(/```json\s*|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    if (
      typeof parsed.summary === 'string' &&
      Array.isArray(parsed.highlights) &&
      parsed.highlights.length === 3 &&
      verifyGroundedNumbers(cleaned, facts).ok
    ) {
      return { summary: parsed.summary, highlights: parsed.highlights };
    }
  } catch (_) {}

  return fallback;
}

module.exports = {
  setAiConfig,
  getActiveProvider,
  moderateChatMessage,
  generateBallCommentary,
  buildDeterministicCommentary,
  answerMatchQuestion,
  answerDeterministic,
  generateInningsSummary,
  verifyGroundedNumbers,
};
