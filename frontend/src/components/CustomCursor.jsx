import { useEffect, useRef } from 'react';

export function CustomCursor() {
  const dotRef = useRef(null);

  useEffect(() => {
    const dot = dotRef.current;
    if (!dot || window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;

    let mouseX = -100;
    let mouseY = -100;
    let currX = -100;
    let currY = -100;
    let rafId = null;

    const onMove = (e) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      const inField = e.target.closest('input, textarea, select');
      if (inField) {
        dot.classList.remove('visible', 'hovering');
        return;
      }
      dot.classList.add('visible');
      const interactive = e.target.closest('a, button, [data-cursor-hover]');
      dot.classList.toggle('hovering', Boolean(interactive));
    };
    const onLeave = () => dot.classList.remove('visible');

    const loop = () => {
      currX += (mouseX - currX) * 0.22;
      currY += (mouseY - currY) * 0.22;
      dot.style.left = `${currX}px`;
      dot.style.top = `${currY}px`;
      rafId = requestAnimationFrame(loop);
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return <div id="mousepointer" ref={dotRef} aria-hidden="true" />;
}
