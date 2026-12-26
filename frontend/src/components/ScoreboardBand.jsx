import { useState } from 'react';
import { Bell, BellOff, Pause, Play, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';

function chipClass(ball) {
  if (ball.wicket) return 'ball-chip wicket';
  if (ball.batsmanRuns === 6) return 'ball-chip six';
  if (ball.batsmanRuns === 4) return 'ball-chip four';
  if (ball.extraType === 'wide' || ball.extraType === 'noball') return 'ball-chip extra';
  return 'ball-chip';
}

export function ScoreboardBand({
  matchId,
  scoreboard,
  wsState,
  lastSeq,
  replayedCount,
  simulatorPaused,
  user,
  wicketNotifications,
  onToggleWicketNotif,
  onReconnect,
}) {
  const [selectedInnings, setSelectedInnings] = useState(null);
  const [simMsg, setSimMsg] = useState('');
  const [simBusy, setSimBusy] = useState(false);

  const activeInningsNum = selectedInnings || scoreboard?.innings || 1;
  const activeCard =
    scoreboard?.inningsCards?.[activeInningsNum - 1] || scoreboard?.inningsCards?.[0] || null;

  async function adminSimulate(payload, label) {
    setSimBusy(true);
    setSimMsg('');
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSimMsg(`Triggered: ${label}`);
    } catch (err) {
      setSimMsg(`Error: ${err.message}`);
    } finally {
      setSimBusy(false);
    }
  }

  return (
    <section id="roots" className="dark-band" aria-live="polite">
      <div className="section-kicker">
        <span>01 / Live Match Engine</span>
        <span>·</span>
        <span>{scoreboard?.series || 'DEMO SERIES'}</span>
      </div>

      <h2 className="manifesto-heading">
        Roots in the pitch, built for <em>live speed.</em>
      </h2>

      <div className="scoreboard-meta-strip">
        <div className="meta-pills">
          <span className={`meta-chip ${wsState === 'live' ? 'blue' : 'red'}`}>
            <span className={`status-dot ${wsState}`} />
            {wsState === 'live' ? 'Streaming Live' : wsState}
          </span>
          <span className="meta-chip mono">Last Seq #{lastSeq}</span>
          {replayedCount > 0 && (
            <span className="meta-chip blue mono">Replayed {replayedCount} missed</span>
          )}
          {simulatorPaused && <span className="meta-chip red">Simulator Paused</span>}
        </div>

        <div className="meta-pills">
          <button
            type="button"
            className="meta-chip"
            onClick={onToggleWicketNotif}
            data-cursor-hover
          >
            {wicketNotifications ? <Bell size={13} /> : <BellOff size={13} />}
            {wicketNotifications ? 'Wicket Alerts On' : 'Enable Wicket Alerts'}
          </button>
          <button
            type="button"
            className="meta-chip"
            onClick={onReconnect}
            title="Test WebSocket reconnect replay"
          >
            <RefreshCw size={12} /> Test Replay
          </button>
        </div>
      </div>

      {!scoreboard ? (
        <div className="empty-state">Waiting for live scoreboard telemetry from `/api/matches/{matchId}`…</div>
      ) : (
        <>
          <div className="scoreboard-hero-grid">
            <div>
              <div className="team-label">
                <span>{scoreboard.battingTeamName || scoreboard.battingTeam}</span>
                <span>vs</span>
                <span>{scoreboard.bowlingTeamName || scoreboard.bowlingTeam}</span>
                {scoreboard.venue && <span>· {scoreboard.venue}</span>}
              </div>

              <div className="tabular">
                <span className="big-score">
                  {scoreboard.runs}
                  <span className="wickets-slash">/</span>
                  {scoreboard.wickets}
                </span>
                <span className="big-overs">({scoreboard.overs} ov)</span>
              </div>

              {scoreboard.resultText && (
                <div className="meta-chip blue" style={{ marginTop: 18 }}>
                  {scoreboard.resultText}
                </div>
              )}
            </div>

            <div className="rate-strip">
              <div className="rate-cell">
                <label>Run Rate</label>
                <strong className="tabular">{scoreboard.runRate}</strong>
              </div>
              <div className="rate-cell">
                <label>Innings</label>
                <strong className="tabular">
                  {scoreboard.innings} / 2
                </strong>
              </div>
              <div className="rate-cell">
                <label>{scoreboard.target ? 'Target' : 'Format'}</label>
                <strong className="tabular">
                  {scoreboard.target ? scoreboard.target : scoreboard.format || 'T6'}
                </strong>
              </div>
              <div className="rate-cell">
                <label>{scoreboard.requiredRunRate ? 'Req Rate' : 'Extras'}</label>
                <strong className="tabular">
                  {scoreboard.requiredRunRate ?? scoreboard.extras?.total ?? 0}
                </strong>
              </div>
            </div>
          </div>

          {/* Current Over Chips */}
          <div className="over-ribbon">
            <div>
              <span className="mono" style={{ fontSize: 11, color: '#9ca0a8', textTransform: 'uppercase', letterSpacing: '0.12em' }}>
                Over {scoreboard.displayOver || scoreboard.currentOver} · {scoreboard.currentOverRuns ?? 0} runs
              </span>
              <div style={{ fontSize: 13, color: '#f5f5f5', marginTop: 4 }}>
                Bowler: <strong>{scoreboard.currentBowler?.name || '—'}</strong>{' '}
                <span className="mono" style={{ color: '#9ca0a8' }}>
                  ({scoreboard.currentBowler?.overs || '0.0'}-{scoreboard.currentBowler?.runs || 0}-{scoreboard.currentBowler?.wickets || 0})
                </span>
              </div>
            </div>

            <div className="over-chips" aria-label="Deliveries in current over">
              {(scoreboard.currentOverBalls || []).length === 0 ? (
                <span className="mono" style={{ fontSize: 12, color: '#9ca0a8' }}>
                  New over ready…
                </span>
              ) : (
                scoreboard.currentOverBalls.map((b) => (
                  <span key={b.seq} className={chipClass(b)} title={`Seq #${b.seq}`}>
                    {b.label}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Innings Switcher */}
          <div className="innings-tabs" role="tablist" aria-label="Scorecard innings selector">
            {[1, 2].map((num) => {
              const card = scoreboard.inningsCards?.[num - 1];
              return (
                <button
                  key={num}
                  type="button"
                  role="tab"
                  aria-selected={activeInningsNum === num}
                  className={`tab-pill ${activeInningsNum === num ? 'active' : ''}`}
                  onClick={() => setSelectedInnings(num)}
                >
                  {card?.battingTeam || `INN ${num}`} · {card ? `${card.runs}/${card.wickets} (${card.overs})` : '0/0'}
                </button>
              );
            })}
          </div>

          {/* Batting & Bowling Tables */}
          {activeCard && (
            <div className="cards-split">
              <div className="stat-panel">
                <div className="stat-panel-head">
                  <span>Batting · {activeCard.battingTeamName || activeCard.battingTeam}</span>
                  <span>Extras {activeCard.extras?.total ?? 0}</span>
                </div>
                <table className="stat-table tabular">
                  <thead>
                    <tr>
                      <th>Batter</th>
                      <th>R</th>
                      <th>B</th>
                      <th>4s</th>
                      <th>6s</th>
                      <th>SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeCard.battingList || []).length === 0 ? (
                      <tr>
                        <td colSpan="6" style={{ color: '#9ca0a8', textAlign: 'left' }}>
                          No deliveries bowled yet in this innings.
                        </td>
                      </tr>
                    ) : (
                      activeCard.battingList.map((b) => {
                        const isStriker =
                          activeInningsNum === scoreboard.innings && b.name === scoreboard.striker?.name && !b.out;
                        const isNonStriker =
                          activeInningsNum === scoreboard.innings && b.name === scoreboard.nonStriker?.name && !b.out;
                        return (
                          <tr key={b.name} className={isStriker ? 'active-row' : ''}>
                            <td>
                              {b.name}
                              {isStriker ? ' *' : isNonStriker ? ' ·' : ''}
                              <span className="batter-dismissal">{b.out ? b.dismissal : 'not out'}</span>
                            </td>
                            <td><strong>{b.runs}</strong></td>
                            <td>{b.balls}</td>
                            <td>{b.fours}</td>
                            <td>{b.sixes}</td>
                            <td>{b.strikeRate}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {activeCard.fallOfWickets?.length > 0 && (
                  <div className="fow-strip">
                    <strong>Fall of wickets:</strong>
                    {activeCard.fallOfWickets
                      .map((f) => `${f.wicket}-${f.score} (${f.player}, ${f.over})`)
                      .join(' · ')}
                  </div>
                )}
              </div>

              <div className="stat-panel">
                <div className="stat-panel-head">
                  <span>Bowling · {activeCard.bowlingTeamName || activeCard.bowlingTeam}</span>
                  <span>Econ</span>
                </div>
                <table className="stat-table tabular">
                  <thead>
                    <tr>
                      <th>Bowler</th>
                      <th>O</th>
                      <th>R</th>
                      <th>W</th>
                      <th>Eco</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeCard.bowlingList || []).length === 0 ? (
                      <tr>
                        <td colSpan="5" style={{ color: '#9ca0a8', textAlign: 'left' }}>
                          Waiting for opening bowler…
                        </td>
                      </tr>
                    ) : (
                      activeCard.bowlingList.map((bw) => (
                        <tr
                          key={bw.name}
                          className={
                            activeInningsNum === scoreboard.innings && bw.name === scoreboard.currentBowler?.name
                              ? 'active-row'
                              : ''
                          }
                        >
                          <td>{bw.name}</td>
                          <td>{bw.overs}</td>
                          <td>{bw.runs}</td>
                          <td><strong>{bw.wickets}</strong></td>
                          <td>{bw.economy}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Admin Simulator Controls (server-enforced admin role) */}
          {user?.role === 'admin' && (
            <div className="admin-bar">
              <div>
                <div className="mono" style={{ fontSize: 11, color: '#65afff', textTransform: 'uppercase', letterSpacing: '0.12em' }}>
                  <ShieldAlert size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
                  Admin Simulator Control
                </div>
                {simMsg && (
                  <div className="mono" style={{ fontSize: 11, color: '#f5f5f5', marginTop: 4 }}>
                    {simMsg}
                  </div>
                )}
              </div>
              <div className="admin-actions">
                <button
                  type="button"
                  className="sim-btn"
                  disabled={simBusy}
                  onClick={() => adminSimulate({ paused: !simulatorPaused }, simulatorPaused ? 'Resume' : 'Pause')}
                >
                  {simulatorPaused ? <Play size={11} style={{ display: 'inline' }} /> : <Pause size={11} style={{ display: 'inline' }} />}{' '}
                  {simulatorPaused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" className="sim-btn" disabled={simBusy} onClick={() => adminSimulate({ runs: 4 }, 'FOUR')}>
                  Bowl 4
                </button>
                <button type="button" className="sim-btn" disabled={simBusy} onClick={() => adminSimulate({ runs: 6 }, 'SIX')}>
                  Bowl 6
                </button>
                <button type="button" className="sim-btn danger" disabled={simBusy} onClick={() => adminSimulate({ wicket: true }, 'WICKET')}>
                  Bowl W
                </button>
                <button type="button" className="sim-btn" disabled={simBusy} onClick={() => adminSimulate({ extraType: 'wide' }, 'Wide')}>
                  Wide
                </button>
                <button type="button" className="sim-btn" disabled={simBusy} onClick={() => adminSimulate({ count: 6 }, '6 balls')}>
                  +6 Balls
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
