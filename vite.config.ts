import { defineConfig } from 'vite';

// The full multithreaded Stockfish.js Lv999 worker needs SharedArrayBuffer.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    headers: crossOriginIsolationHeaders,
    // Lv999's native Stockfish process lives behind server/index.mjs; start it with `npm run dev:api`.
    proxy: { '/api': 'http://127.0.0.1:4174' },
  },
  preview: { host: '0.0.0.0', port: 4173, headers: crossOriginIsolationHeaders },
});
