import { useRef, useState } from 'react';
import { RotateCw, Video } from 'lucide-react';

export function CraftShowcase({ scoreboard, lastSeq }) {
  const [angle, setAngle] = useState(0);
  const dragRef = useRef({ active: false, startX: 0, baseAngle: 0 });

  const onPointerDown = (e) => {
    dragRef.current = { active: true, startX: e.clientX, baseAngle: angle };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    setAngle(dragRef.current.baseAngle + dx * 0.9);
  };
  const onPointerUp = () => {
    dragRef.current.active = false;
  };

  return (
    <section id="craft" className="craft-band">
      <div className="section-kicker">
        <span>03 / Willow &amp; Leather</span>
        <span>·</span>
        <span>Tactile Editorial Motion</span>
      </div>

      <h2 className="manifesto-heading">
        Sweet spot meets <em>seam movement.</em>
      </h2>

      <div className="craft-grid">
        <div className="craft-impact-frame" data-cursor-hover>
          <img
            src="/assets/impact-dark.jpg"
            alt="Macro editorial shot of a stitched red leather cricket ball striking the sweet spot of an English willow bat"
            className="craft-impact-img"
            loading="lazy"
          />
          <div className="craft-video-caption">
            <span>
              <Video size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
              HIGH-SPEED MACRO · SWEET SPOT IMPACT
            </span>
            <span style={{ color: '#65afff' }}>16:9 SLOW-MO</span>
          </div>
        </div>

        <div className="craft-ball-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="mono" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#666666' }}>
              Interactive Seam Ball
            </span>
            <span className="mono" style={{ fontSize: 11, color: '#c83228' }}>
              <RotateCw size={11} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 4 }} />
              Drag to spin
            </span>
          </div>

          <div
            className="spin-stage"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            data-cursor-hover
            role="img"
            aria-label="Interactive stitched red leather cricket ball; drag horizontally to rotate"
          >
            <div className="solo-ball-clip">
              <img
                src="/assets/cricket-ball-solo.jpg"
                alt="Single red leather cricket ball with hand-stitched white seam"
                className="solo-ball-img"
                style={{ transform: `scale(1.62) rotate(${angle}deg)` }}
                draggable="false"
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid rgba(27,28,30,0.12)', paddingTop: 14, fontFamily: 'var(--font-mono)', fontSize: 12 }}>
            <span>SEAM ANGLE</span>
            <strong>{Math.round(((angle % 360) + 360) % 360)}°</strong>
          </div>
        </div>
      </div>

      <div className="poster-strip">
        <img
          src="/assets/stadium-editorial.jpg"
          alt="Monochrome architectural photograph of cricket stadium floodlights and pitch at dusk"
          className="stadium-img"
          loading="lazy"
        />

        <div className="poster-stats">
          <div className="poster-stat-item">
            <strong className="tabular">&lt;1s</strong>
            <span>WebSocket fan-out SLA</span>
          </div>
          <div className="poster-stat-item">
            <strong className="tabular">#{lastSeq}</strong>
            <span>Monotonic ball sequence</span>
          </div>
          <div className="poster-stat-item">
            <strong className="tabular">{scoreboard?.runRate || '0.00'}</strong>
            <span>Live current run rate</span>
          </div>
          <div className="poster-stat-item">
            <strong className="tabular">5/10s</strong>
            <span>Rate limit + AI mod</span>
          </div>
        </div>
      </div>
    </section>
  );
}
