import { useCallback, useEffect, useState } from 'react';
import { apiFetch, clearAuth, getStoredUser } from './lib/api';
import { useMatchStream } from './lib/useMatchStream';
import { CustomCursor } from './components/CustomCursor';
import { Preloader } from './components/Preloader';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { ScoreboardBand } from './components/ScoreboardBand';
import { FeedSection } from './components/FeedSection';
import { CraftShowcase } from './components/CraftShowcase';
import { PredictSection } from './components/PredictSection';
import { AskSection } from './components/AskSection';
import { ChatAndMatches } from './components/ChatAndMatches';
import { Footer } from './components/Footer';
import { AuthModal } from './components/AuthModal';

export default function App() {
  const [matchId, setMatchId] = useState('demo');
  const [matches, setMatches] = useState([]);
  const [user, setUser] = useState(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [wicketNotifications, setWicketNotifications] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_theme') || 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('krikbuzz_theme', theme);
    } catch {}
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const stream = useMatchStream(matchId, { wicketNotifications });

  const loadMatches = useCallback(() => {
    apiFetch('/api/matches')
      .then((res) => setMatches(res.matches || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadMatches();
    const timer = setInterval(loadMatches, 8000);
    return () => clearInterval(timer);
  }, [loadMatches]);

  async function toggleWicketNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (!wicketNotifications) {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      setWicketNotifications(perm === 'granted');
    } else {
      setWicketNotifications(false);
    }
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
  }

  return (
    <>
      <CustomCursor />
      <Preloader />

      <Navbar
        user={user}
        wsState={stream.wsState}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
      />

      {stream.wicketAlert && (
        <div
          className="wicket-toast"
          role="alert"
          onClick={stream.dismissWicketAlert}
        >
          <span>● WICKET</span>
          <span>{stream.wicketAlert.text}</span>
        </div>
      )}

      <main>
        <HeroSection
          scoreboard={stream.scoreboard}
          wsState={stream.wsState}
          lastSeq={stream.lastSeq}
          latencyMs={stream.latencyMs}
        />

        <ScoreboardBand
          matchId={matchId}
          scoreboard={stream.scoreboard}
          wsState={stream.wsState}
          lastSeq={stream.lastSeq}
          replayedCount={stream.replayedCount}
          simulatorPaused={stream.simulatorPaused}
          user={user}
          wicketNotifications={wicketNotifications}
          onToggleWicketNotif={toggleWicketNotifications}
          onReconnect={stream.reconnectNow}
        />

        <FeedSection
          balls={stream.balls}
          latestSummary={stream.latestSummary}
        />

        <CraftShowcase
          scoreboard={stream.scoreboard}
          lastSeq={stream.lastSeq}
        />

        <PredictSection
          matchId={matchId}
          scoreboard={stream.scoreboard}
          leaderboard={stream.leaderboard}
          user={user}
          onOpenAuth={() => setAuthOpen(true)}
          onRefreshLeaderboard={stream.refreshLeaderboard}
        />

        <AskSection matchId={matchId} />

        <ChatAndMatches
          matchId={matchId}
          matches={matches}
          chat={stream.chat}
          user={user}
          onSelectMatch={(id) => {
            setMatchId(id);
            document.getElementById('roots')?.scrollIntoView({ behavior: 'smooth' });
          }}
          onOpenAuth={() => setAuthOpen(true)}
        />
      </main>

      <Footer wsState={stream.wsState} lastSeq={stream.lastSeq} />

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthed={(u) => {
          setUser(u);
          // Connect Page 1 (Editorial Home) -> Page 2 (Live Match Console) immediately after login/signup
          window.location.href = '/classic/';
        }}
      />
    </>
  );
}
