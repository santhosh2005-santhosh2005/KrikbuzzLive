'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const frontendDir = path.join(root, 'frontend');
const distDir = path.join(frontendDir, 'dist');
const classicDistDir = path.join(distDir, 'classic');
const publicDir = path.join(root, 'public');

console.log('[build-vercel] Building Vite frontend...');
execSync('npm run build', { cwd: frontendDir, stdio: 'inherit' });

console.log('[build-vercel] Copying classic match console to frontend/dist/classic...');
fs.rmSync(classicDistDir, { recursive: true, force: true });
fs.cpSync(publicDir, classicDistDir, { recursive: true });

console.log('[build-vercel] Copying sw.js to frontend/dist/sw.js...');
fs.copyFileSync(path.join(publicDir, 'sw.js'), path.join(distDir, 'sw.js'));

const apiUrl = (process.env.VITE_API_URL || '').replace(/\/+$/, '');
console.log(`[build-vercel] Writing classic runtime config (API_BASE=${apiUrl || '(same-origin)'})...`);
fs.writeFileSync(
  path.join(classicDistDir, 'config.js'),
  `window.__KRIKBUZZ_API_URL__ = ${JSON.stringify(apiUrl)};\n`
);

console.log('[build-vercel] Done! Output ready in frontend/dist (includes / and /classic/).');
