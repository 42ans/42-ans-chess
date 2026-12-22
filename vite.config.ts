import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    // Lv999's native Stockfish process lives behind server/index.mjs; start it with `npm run dev:api`.
    proxy: { '/api': 'http://127.0.0.1:4174' },
  },
  preview: { host: '0.0.0.0', port: 4173 },
});
