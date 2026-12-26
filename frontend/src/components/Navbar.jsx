import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const NAV_ITEMS = [
  { idx: '01', label: 'Scoreboard', href: '#roots' },
  { idx: '02', label: 'Ball Feed', href: '#feed' },
  { idx: '03', label: 'Bat & Ball', href: '#craft' },
  { idx: '04', label: 'Predictions', href: '#predict' },
  { idx: '05', label: 'Ask AI', href: '#ask' },
  { idx: '06', label: 'Fan Chat', href: '#chat' },
  { idx: '07', label: 'Match Console ↗', href: '/classic/' },
];

export function Navbar({ user, onOpenAuth, onLogout, wsState, theme, onToggleTheme }) {
  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <header className="site-header">
        <a className="brand-mark" href="#start" aria-label="Krikbuzz Live home">
          <span className="brand-dot" aria-hidden="true" />
          krikbuzz
        </a>

        <div className="header-nav">
          <nav className="header-links" aria-label="Primary navigation">
            <a className="header-link" href="#roots">Live</a>
            <a className="header-link" href="#feed">Feed</a>
            <a className="header-link" href="#predict">Predict</a>
            <a className="header-link" href="#ask">Ask AI</a>
            <a className="header-link" href="#chat">Chat</a>
            <a className="header-link" href="/classic/">Console ↗</a>
          </nav>

          <button
            type="button"
            className="header-theme-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          {user ? (
            <button
              type="button"
              className="header-auth-btn"
              onClick={onLogout}
              title={`Signed in as ${user.email} (${user.role})`}
            >
              {user.name.split(' ')[0]} · Sign out
            </button>
          ) : (
            <button type="button" className="header-auth-btn" onClick={onOpenAuth}>
              Sign in
            </button>
          )}

          <button
            type="button"
            className={`menu-toggle ${menuOpen ? 'open' : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-controls="nav_mobile"
          >
            <span>{menuOpen ? 'Close' : 'Menu'}</span>
            <span className="menu-bars" aria-hidden="true">
              <span />
              <span />
            </span>
          </button>
        </div>
      </header>

      <div id="nav_mobile" className={menuOpen ? 'open' : ''} aria-hidden={!menuOpen}>
        <div className="overlay-inner">
          <nav className="overlay-links" aria-label="Full screen navigation">
            {NAV_ITEMS.map((item) => (
              <a key={item.idx} className="overlay-link" href={item.href} onClick={closeMenu}>
                <span className="overlay-idx">{item.idx}</span>
                <span>{item.label}</span>
              </a>
            ))}
          </nav>

          <div className="overlay-footer">
            <div>
              STREAM: {String(wsState || 'offline').toUpperCase()} · WEBSOCKET REPLAY ACTIVE
            </div>
            <div>
              {user
                ? `SIGNED IN: ${String(user.name || '').toUpperCase()} (${String(user.role || 'fan').toUpperCase()})`
                : 'GUEST VIEW — SIGN IN TO PREDICT & CHAT'}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
