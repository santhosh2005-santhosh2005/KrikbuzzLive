import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ArrowDownRight, Radio } from 'lucide-react';

gsap.registerPlugin(ScrollTrigger);

export function HeroSection({ scoreboard, wsState, lastSeq, latencyMs }) {
  const sectionRef = useRef(null);
  const artworkRef = useRef(null);
  const blackFadeRef = useRef(null);
  const titleRef = useRef(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      // Scroll-linked parallax & #sfondo_black transition (never hides elements on mount)
      if (artworkRef.current && sectionRef.current) {
        gsap.to(artworkRef.current, {
          yPercent: -12,
          scale: 1.06,
          rotation: -1.5,
          ease: 'none',
          scrollTrigger: {
            trigger: sectionRef.current,
            start: 'top top',
            end: 'bottom top',
            scrub: 0.6,
          },
        });
      }

      if (titleRef.current && sectionRef.current) {
        gsap.to(titleRef.current, {
          yPercent: 16,
          opacity: 0.35,
          ease: 'none',
          scrollTrigger: {
            trigger: sectionRef.current,
            start: 'top top',
            end: 'bottom top',
            scrub: 0.6,
          },
        });
      }

      if (blackFadeRef.current && sectionRef.current) {
        gsap.to(blackFadeRef.current, {
          opacity: 0.9,
          ease: 'none',
          scrollTrigger: {
            trigger: sectionRef.current,
            start: '60% top',
            end: 'bottom top',
            scrub: 0.4,
          },
        });
      }
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  const scoreText = scoreboard ? `${scoreboard.runs}/${scoreboard.wickets}` : '—/—';
  const oversText = scoreboard ? `${scoreboard.overs} ov` : '0.0 ov';
  const battingTeam = scoreboard?.battingTeam || 'DEMO';
  const bowlingTeam = scoreboard?.bowlingTeam || 'LIVE';

  return (
    <section id="start" className="hero-section" ref={sectionRef}>
      <div className="hero-top-grid">
        <div>
          <div className="hero-live-pill hero-anim hero-anim-1">
            <span className={`status-dot ${wsState}`} aria-hidden="true" />
            <span>
              {wsState === 'live' ? 'Live Socket' : String(wsState || 'offline').toUpperCase()} · {battingTeam} vs {bowlingTeam}
            </span>
            <span className="mono" style={{ opacity: 0.6 }}>
              SEQ #{lastSeq}
              {latencyMs ? ` · ${latencyMs}ms` : ''}
            </span>
          </div>

          <h1 className="hero-giant-title hero-anim hero-anim-2" ref={titleRef}>
            krikbuzz<span className="serif-accent">.</span>live
          </h1>
        </div>

        <ul className="hero-eyebrow-list hero-anim hero-anim-2" aria-label="Capabilities">
          <li><strong>Real-Time</strong> Match Centre</li>
          <li>WebSocket <strong>Replay</strong></li>
          <li>Over <strong>Predictions</strong></li>
          <li>Grounded <strong>AI Commentary</strong></li>
        </ul>
      </div>

      <div className="hero-stage">
        <div className="hero-artwork-frame hero-anim hero-anim-3" ref={artworkRef} data-cursor-hover>
          <img
            src="/assets/hero-bat-ball.jpg"
            alt="Minimalist studio composition of a red stitched leather cricket ball floating beside an English willow bat"
            className="hero-artwork-img"
            loading="eager"
          />

          <a href="#roots" className="hero-floating-score" aria-label="Jump to live scoreboard">
            <div className="hero-score-kicker">
              <span>{battingTeam} INNINGS {scoreboard?.innings || 1}</span>
              <span>CRR {scoreboard?.runRate || '0.00'}</span>
            </div>
            <div className="hero-score-val tabular">{scoreText}</div>
            <div className="hero-score-sub">
              {oversText}
              {scoreboard?.target ? ` · TARGET ${scoreboard.target}` : ' · EVERY BALL < 1s'}
            </div>
          </a>
        </div>
      </div>

      <div className="hero-bottom-bar hero-anim hero-anim-4">
        <p className="hero-subline">
          Built for millions opening the same screen at the exact second.{' '}
          <strong>Red leather, English willow, zero missed balls.</strong>
        </p>

        <div className="hero-cta-group">
          <a href="#roots" className="btn-editorial">
            <Radio size={14} /> Open Live Scoreboard
          </a>
          <a href="/classic/" className="btn-editorial ghost">
            Classic Match Console <ArrowDownRight size={15} />
          </a>
        </div>
      </div>

      <div className="sfondo-black" ref={blackFadeRef} aria-hidden="true" />
    </section>
  );
}
