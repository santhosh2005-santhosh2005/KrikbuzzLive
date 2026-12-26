import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

export function Footer({ wsState, lastSeq }) {
  const [health, setHealth] = useState(null);

  useEffect(() => {
    apiFetch('/api/health')
      .then((res) => setHealth(res))
      .catch(() => setHealth(null));
  }, []);

  return (
    <footer id="footer">
      <h2 id="titoloFooter">
        Play <em>ball.</em>
      </h2>

      <div className="footer-grid">
        <div>
          <h4>Krikbuzz Live</h4>
          <p style={{ margin: 0, maxWidth: '30ch', fontWeight: 500 }}>
            Editorial real-time cricket match centre engineered with sub-second WebSocket replay,
            predictions, moderated chat, and grounded AI.
          </p>
        </div>

        <div>
          <h4>Navigate</h4>
          <ul>
            <li><a href="#start">Hero / Top</a></li>
            <li><a href="#roots">Live Scoreboard</a></li>
            <li><a href="#feed">Ball-by-Ball Feed</a></li>
            <li><a href="#predict">Predictions &amp; Leaderboard</a></li>
            <li><a href="#ask">Ask the Match</a></li>
            <li><a href="#chat">Fan Chat</a></li>
            <li><a href="/classic/">Classic Match Console ↗</a></li>
          </ul>
        </div>

        <div>
          <h4>Live Telemetry</h4>
          <ul className="mono" style={{ fontSize: 12 }}>
            <li>API: {health?.status ? String(health.status).toUpperCase() : 'OFFLINE'}</li>
            <li>WS: {(wsState || 'offline').toUpperCase()}</li>
            <li>SEQ: #{lastSeq}</li>
            <li>PUBSUB: {health?.pubsubMode ? String(health.pubsubMode).toUpperCase() : '—'}</li>
            <li>AI: {health?.aiProvider || '—'}</li>
          </ul>
        </div>

        <div>
          <h4>Custom Media</h4>
          <p style={{ margin: 0, maxWidth: '30ch', fontSize: 13 }}>
            Drop any cricket bat/ball slow-motion MP4 into{' '}
            <code className="mono">frontend/public/assets/</code> to upgrade the showcase frame.
          </p>
        </div>
      </div>

      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Krikbuzz Live</span>
        <span>Editorial layout inspired by Swiss grotesk &amp; Danilo De Marco</span>
      </div>
    </footer>
  );
}
