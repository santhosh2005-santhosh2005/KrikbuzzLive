import { useState } from 'react';
import { Mic, MicOff, Send } from 'lucide-react';
import { apiFetch } from '../lib/api';

const QUICK_PROMPTS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many wickets have fallen?',
  'Who has the best bowling figures?',
  "What's the weather at the stadium?",
];

export function AskSection({ matchId }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);

  async function askQuestion(qText) {
    const clean = (qText ?? question).trim();
    if (!clean) return;
    setQuestion(clean);
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: clean }),
      });
      setAnswer(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleVoice() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Voice recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    const rec = new SpeechRecognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setError('Microphone capture failed or permission denied.');
    };
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) askQuestion(transcript);
    };
    rec.start();
  }

  return (
    <section id="ask" className="ask-band">
      <div className="section-kicker" style={{ color: '#c83228' }}>
        <span>05 / Strictly Grounded AI</span>
        <span>·</span>
        <span>Zero Hallucinated Numbers</span>
      </div>

      <h2 className="ask-giant-serif">
        Ask the <em>match.</em>
      </h2>

      <p className="editorial-p">
        Every answer is verified against the stored ball database snapshot. Ask who leads scoring,
        who bowled the tightest over, or test the guardrail with an out-of-scope question like the
        weather.
      </p>

      <form
        className="ask-form-bar"
        onSubmit={(e) => {
          e.preventDefault();
          askQuestion(question);
        }}
      >
        <input
          type="text"
          className="ask-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask anything about the live match…"
          maxLength={300}
          aria-label="Ask the match a question"
        />
        <button
          type="button"
          className="btn-editorial ghost"
          onClick={handleVoice}
          aria-label="Ask using voice"
        >
          {listening ? <MicOff size={15} /> : <Mic size={15} />}
          {listening ? 'Listening…' : 'Voice'}
        </button>
        <button type="submit" className="btn-editorial" disabled={loading || !question.trim()}>
          <Send size={14} /> {loading ? 'Checking DB…' : 'Ask'}
        </button>
      </form>

      <div className="prompt-chips">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="prompt-chip"
            onClick={() => askQuestion(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      {error && <div className="inline-alert">{error}</div>}

      {answer && (
        <article className={`ask-answer-card ${answer.refused ? 'refused' : ''}`} aria-live="polite">
          <div className="ask-badges">
            <span className={`tiny-badge ${answer.refused ? 'red' : 'blue'}`}>
              {answer.refused ? 'Refused · Out of Scope' : 'Verified Grounded'}
            </span>
            {answer.source && <span className="tiny-badge">{answer.source}</span>}
          </div>
          <p>{answer.answer}</p>
        </article>
      )}
    </section>
  );
}
