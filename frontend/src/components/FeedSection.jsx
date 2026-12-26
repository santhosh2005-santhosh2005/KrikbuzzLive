import { useMemo, useState } from 'react';

function badgeClass(ball) {
  if (ball.wicket) return 'ball-badge wicket';
  if (ball.batsmanRuns === 6) return 'ball-badge six';
  if (ball.batsmanRuns === 4) return 'ball-badge four';
  if (ball.extraType === 'wide' || ball.extraType === 'noball') return 'ball-badge extra';
  return 'ball-badge';
}

function ballText(ball) {
  if (ball.wicket) return ball.extraRuns > 0 ? `${ball.runs}W` : 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'wd';
  if (ball.extraType === 'noball') return ball.runs > 1 ? `${ball.runs}nb` : 'nb';
  if (ball.extraType === 'legbye') return `${ball.runs}lb`;
  if (ball.extraType === 'bye') return `${ball.runs}b`;
  return String(ball.runs ?? 0);
}

const FILTERS = [
  { id: 'all', label: 'All balls' },
  { id: 'boundaries', label: '4s & 6s' },
  { id: 'wickets', label: 'Wickets' },
  { id: 'extras', label: 'Extras' },
];

export function FeedSection({ balls, latestSummary }) {
  const [filter, setFilter] = useState('all');

  const filtered = useMemo(() => {
    if (filter === 'boundaries') return balls.filter((b) => b.batsmanRuns === 4 || b.batsmanRuns === 6);
    if (filter === 'wickets') return balls.filter((b) => b.wicket);
    if (filter === 'extras') return balls.filter((b) => b.extraType);
    return balls;
  }, [balls, filter]);

  return (
    <section id="feed" className="light-band">
      <div className="split-editorial">
        <div className="sticky-col">
          <div className="section-kicker">
            <span>02 / Ball-by-Ball Stream</span>
          </div>
          <h2 className="editorial-h2">
            Every ball.
            <br />
            Every second.
          </h2>
          <p className="editorial-p">
            Every delivery hits the persistent log with a strictly increasing sequence number and fans
            out over WebSockets instantly. AI commentary generates asynchronously from ball facts
            only — so it never blocks the live score.
          </p>

          <div className="filter-row" role="group" aria-label="Filter deliveries">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`filter-pill ${filter === f.id ? 'active' : ''}`}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {latestSummary && (
            <div className="summary-callout">
              <h3>AI Innings Summary · Innings {latestSummary.innings} ({latestSummary.battingTeam})</h3>
              <p>{latestSummary.summary}</p>
              {Array.isArray(latestSummary.highlights) && latestSummary.highlights.length > 0 && (
                <ul>
                  {latestSummary.highlights.slice(0, 3).map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="ball-feed-list" aria-live="polite" aria-label="Live ball by ball feed">
          {filtered.length === 0 ? (
            <div className="empty-state">
              {balls.length === 0
                ? 'Listening for incoming deliveries…'
                : `No deliveries match the "${filter}" filter yet.`}
            </div>
          ) : (
            filtered.slice(0, 26).map((ball) => (
              <article key={ball.seq} className="ball-row">
                <div className="ball-ov tabular">
                  {ball.over - 1}.{ball.ballInOver}
                  <small>#{ball.seq}</small>
                </div>

                <div className={badgeClass(ball)}>{ballText(ball)}</div>

                <div>
                  <div className="ball-body-head">
                    <span>
                      {ball.bowler} to {ball.batter}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: '#666666' }}>
                      INN {ball.innings} · {ball.battingTeam}
                    </span>
                  </div>
                  <p className={`ball-body-commentary ${ball.commentary ? '' : 'pending'}`}>
                    {ball.commentary
                      ? ball.commentary
                      : ball.wicket
                      ? `WICKET! ${ball.dismissedPlayer || ball.batter} dismissed (${ball.wicketType || 'out'}). Generating commentary…`
                      : `${ball.runs} run${ball.runs === 1 ? '' : 's'} recorded. Grounded commentary arriving…`}
                  </p>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
