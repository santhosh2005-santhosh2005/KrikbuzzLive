import { useEffect, useState } from 'react';
import { Lock, Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';

const BUCKETS = [
  { id: '0-5', label: 'Low', hint: '0–5 runs' },
  { id: '6-10', label: 'Steady', hint: '6–10 runs' },
  { id: '11+', label: 'Big Over', hint: '11+ runs' },
];

export function PredictSection({ matchId, scoreboard, leaderboard, user, onOpenAuth, onRefreshLeaderboard }) {
  const openOvers = scoreboard?.openOvers || [];
  const [selectedKey, setSelectedKey] = useState('');
  const [bucket, setBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [status, setStatus] = useState({ type: '', text: '' });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (openOvers.length > 0) {
      const exists = openOvers.some((o) => `${o.innings}-${o.over}` === selectedKey);
      if (!exists) setSelectedKey(`${openOvers[0].innings}-${openOvers[0].over}`);
    } else {
      setSelectedKey('');
    }
  }, [openOvers, selectedKey]);

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`)
      .then((res) => setMyPredictions(res.predictions || []))
      .catch(() => {});
  }, [matchId, user, scoreboard?.latestSeq]);

  async function handleSubmit() {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!selectedKey) {
      setStatus({ type: 'err', text: 'No upcoming over open right now.' });
      return;
    }
    const [innings, over] = selectedKey.split('-').map((n) => Number.parseInt(n, 10));
    setSubmitting(true);
    setStatus({ type: '', text: '' });
    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        body: JSON.stringify({ innings, over, bucket }),
      });
      setMyPredictions((prev) => [res.prediction, ...prev]);
      setStatus({
        type: 'ok',
        text: `Locked in "${bucket}" for Innings ${innings}, Over ${over}. Exact = 10 pts, adjacent = 3 pts.`,
      });
      onRefreshLeaderboard?.();
    } catch (err) {
      setStatus({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="predict" className="light-band">
      <div className="section-kicker">
        <span>04 / Fan Game</span>
        <span>·</span>
        <span>10 pts Exact · 3 pts Adjacent</span>
      </div>

      <h2 className="editorial-h2">
        Call the over before
        <br />
        the first ball drops.
      </h2>

      <div className="predict-grid">
        {/* 01. Predictions */}
        <div>
          <div className="numbered-head">
            <span className="numbered-idx">01.</span>
            <h3>Over Predictions</h3>
          </div>

          {openOvers.length === 0 ? (
            <div className="empty-state">
              <Lock size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
              All overs in this cycle have started or completed. Next cycle opens automatically!
            </div>
          ) : (
            <>
              <div className="mono" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#666666', marginBottom: 10 }}>
                Select upcoming over (locks on ball 1)
              </div>
              <div className="over-select-row">
                {openOvers.slice(0, 8).map((o) => {
                  const key = `${o.innings}-${o.over}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`over-pill ${selectedKey === key ? 'active' : ''}`}
                      onClick={() => setSelectedKey(key)}
                    >
                      INN {o.innings} · OV {o.over}
                    </button>
                  );
                })}
              </div>

              <div className="bucket-grid">
                {BUCKETS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`bucket-card ${bucket === b.id ? 'selected' : ''}`}
                    onClick={() => setBucket(b.id)}
                  >
                    <strong>{b.id}</strong>
                    <span>{b.label} · {b.hint}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="btn-editorial"
                disabled={submitting}
                onClick={handleSubmit}
              >
                {user ? (submitting ? 'Locking…' : `Lock Prediction (${bucket})`) : 'Sign in to Predict'}
              </button>
            </>
          )}

          {status.text && (
            <div className={`inline-alert ${status.type === 'ok' ? 'ok' : ''}`} role="status">
              {status.text}
            </div>
          )}

          {myPredictions.length > 0 && (
            <div className="pred-history">
              <div className="mono" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#666666' }}>
                Your Predictions (Current Cycle)
              </div>
              {myPredictions.map((p) => (
                <div key={p.id} className="pred-history-item">
                  <span>INN {p.innings} · OV {p.over} → <strong>{p.bucket}</strong></span>
                  <span>
                    {p.scored
                      ? `${p.actualRuns} runs · +${p.pointsAwarded} pts`
                      : 'Pending'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 02. Leaderboard */}
        <div>
          <div className="numbered-head">
            <span className="numbered-idx">02.</span>
            <h3>Live Leaderboard</h3>
          </div>

          {leaderboard.length === 0 ? (
            <div className="empty-state">
              <Trophy size={16} style={{ display: 'inline', verticalAlign: '-3px', marginRight: 6 }} />
              No fan scores yet. Predict an over to claim rank #01.
            </div>
          ) : (
            <div className="leaderboard-list">
              {leaderboard.slice(0, 10).map((entry, idx) => (
                <div key={entry.userId || entry.name} className="lb-row">
                  <span className="lb-rank">#{String(idx + 1).padStart(2, '0')}</span>
                  <div>
                    <div className="lb-name">{entry.userName || entry.name}</div>
                    <div className="lb-meta">
                      {entry.exactHits ?? entry.exactCount ?? 0} exact · {entry.predictions ?? entry.totalPredictions ?? 0} calls
                    </div>
                  </div>
                  <div className="lb-pts tabular">{entry.totalPoints ?? entry.points ?? 0}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
