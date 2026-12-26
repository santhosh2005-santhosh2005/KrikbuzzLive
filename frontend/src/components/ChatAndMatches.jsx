import { useEffect, useRef, useState } from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';

export function ChatAndMatches({ matchId, matches, chat, user, onSelectMatch, onOpenAuth }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const streamRef = useRef(null);

  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [chat.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    setSending(true);
    setError('');
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: clean }),
      });
      setText('');
    } catch (err) {
      if (err.status === 422) {
        setError(`Blocked by AI moderation (422): ${err.message}`);
      } else if (err.status === 429) {
        setError(`Rate limit (429): ${err.message}`);
      } else {
        setError(err.message);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section id="chat" className="dark-band" style={{ borderTop: '1px solid rgba(245,245,245,0.12)' }}>
      <div className="section-kicker">
        <span>06 / Stand &amp; Fixtures</span>
        <span>·</span>
        <span>5 msgs / 10s · AI Moderated</span>
      </div>

      <h2 className="manifesto-heading">
        Live fan stand &amp; <em>match rooms.</em>
      </h2>

      <div className="chat-matches-grid">
        <div>
          <div className="chat-box">
            <div className="chat-head">
              <span>Match Chat · #{matchId}</span>
              <span style={{ color: '#65afff' }}>
                <ShieldCheck size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }} />
                Moderation Active
              </span>
            </div>

            <div className="chat-stream" ref={streamRef} aria-live="polite">
              {chat.length === 0 ? (
                <div className="empty-state" style={{ margin: 'auto 0' }}>
                  No messages yet. Start the chant for this over!
                </div>
              ) : (
                chat.map((m) => (
                  <div key={m.id} className={`chat-msg ${m.userRole === 'admin' ? 'admin' : ''}`}>
                    <div className="chat-msg-meta">
                      <span>
                        {m.userName} {m.userRole === 'admin' ? '· ADMIN' : ''}
                      </span>
                      <span style={{ opacity: 0.6 }}>
                        {m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <p>{m.text}</p>
                  </div>
                ))
              )}
            </div>

            <form className="chat-form" onSubmit={handleSend}>
              <input
                type="text"
                className="chat-input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={user ? 'Say something to the stand…' : 'Sign in to join fan chat…'}
                maxLength={280}
                aria-label="Chat message"
              />
              <button type="submit" className="btn-editorial light" disabled={sending}>
                <Send size={13} /> {user ? 'Send' : 'Sign in'}
              </button>
            </form>
          </div>
          {error && (
            <div className="inline-alert dark" role="alert">
              {error}
            </div>
          )}
        </div>

        <div>
          <div className="mono" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.14em', color: '#9ca0a8', marginBottom: 14 }}>
            Active Match Centres ({matches.length})
          </div>

          <div className="match-list-stack">
            {matches.length === 0 ? (
              <div className="empty-state">Fetching matches from `/api/matches`…</div>
            ) : (
              matches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`match-card ${m.id === matchId ? 'active' : ''}`}
                  onClick={() => onSelectMatch(m.id)}
                >
                  <div className="match-card-top">
                    <span>{m.series || m.format}</span>
                    <span>{m.status === 'live' ? '● LIVE' : String(m.status || 'UPCOMING').toUpperCase()}</span>
                  </div>
                  <div className="match-card-title">{m.title}</div>
                  <div className="match-card-score tabular">
                    {m.battingTeam} {m.runs}/{m.wickets} ({m.overs} ov) · CRR {m.runRate}
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: '#9ca0a8', marginTop: 6 }}>
                    {m.venue} · Seq #{m.latestSeq}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
