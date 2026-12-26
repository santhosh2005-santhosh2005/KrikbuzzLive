# Krikbuzz Live — Editorial Frontend

A React + Vite + GSAP frontend inside `frontend/` inspired by the editorial rhythm, palette (`#f5f5f5` / `#1b1c1e` / `#65AFFF`), bold grotesk + serif typography, custom `mix-blend-mode: difference` cursor, fullscreen overlay navigation, and smooth scroll-linked parallax transitions of [danilodemarco.com](https://www.danilodemarco.com/) — reimagined for **Krikbuzz Live** with bespoke red leather cricket ball & English willow bat studio artwork.

## Run Locally

1. Start the Krikbuzz Live backend (from repo root):
   ```bash
   npm start
   ```
   *(Runs on `http://localhost:3000` with live WebSocket hub at `ws://localhost:3000/ws`.)*

2. Start this frontend (in a second terminal):
   ```bash
   cd frontend
   npm run dev
   ```
   Open **http://localhost:5173** — `/api` and `/ws` are proxied automatically to `localhost:3000` via `vite.config.js`.

3. Production build:
   ```bash
   cd frontend
   npm run build
   ```

## Custom Bat & Ball Video (Optional)

All 4 editorial visuals in `public/assets/` (`hero-bat-ball.jpg`, `impact-dark.jpg`, `cricket-ball-solo.jpg`, `stadium-editorial.jpg`) are ready out of the box. If you'd like a looping slow-motion video in the showcase section, share or drop a 16:9 MP4 (e.g. `bat-ball-loop.mp4`) into `public/assets/` and swap the `<img>` inside `src/components/CraftShowcase.jsx` for a muted looping `<video autoPlay loop muted playsInline>`.
