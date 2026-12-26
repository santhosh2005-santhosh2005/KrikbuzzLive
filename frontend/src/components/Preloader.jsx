import { useEffect, useState } from 'react';

export function Preloader({ onDone }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => {
      setHidden(true);
      onDone?.();
    }, 550);
    return () => clearTimeout(t1);
  }, [onDone]);

  return (
    <div id="loading" className={hidden ? 'done' : ''} aria-hidden={hidden}>
      <div className="loading-ball-wrap">
        <svg className="loading-ball" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="32" cy="32" r="28" fill="#c83228" />
          <path d="M12 18C24 26 40 26 52 18" stroke="#f5f5f5" strokeWidth="2.4" strokeDasharray="4 3" />
          <path d="M12 46C24 38 40 38 52 46" stroke="#f5f5f5" strokeWidth="2.4" strokeDasharray="4 3" />
          <path d="M7 32C22 30 42 30 57 32" stroke="#1b1c1e" strokeWidth="1.2" opacity="0.4" />
        </svg>
      </div>
      <div className="loading-wordmark">
        krikbuzz<span>.</span>live
      </div>
      <div className="loading-meta">Connecting live pitch feed · seq replay ready</div>
    </div>
  );
}
