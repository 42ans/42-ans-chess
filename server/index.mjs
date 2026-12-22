/**
 * Self-contained preview server for the local chess demo.
 *
 * It serves the built Vite assets from dist/ and exposes the small loopback-only
 * (network-reachable preview, but same-origin) Lv999 native-engine API. Levels
 * 1–8 never hit this API; they still run in the browser's WASM worker.
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { ROOT, createEngineRuntime } from './engine-runtime.mjs';
import { EngineCancelledError } from './uci-engine.mjs';

const DIST = path.join(ROOT, 'dist');
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 4173);
const MAX_BODY_BYTES = 8 * 1024;

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.wasm', 'application/wasm'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

// Multithreaded full Stockfish.js (online Lv999) needs SharedArrayBuffer.
const CROSS_ORIGIN_ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function sendJson(res, statusCode, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

const FEN_PATTERN = /^[A-Za-z0-9/ -]+$/;
const JOB_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

function validateMoveRequest(body) {
  const fen = typeof body.fen === 'string' ? body.fen.trim() : '';
  if (!fen || fen.length > 120 || !FEN_PATTERN.test(fen) || fen.split(/\s+/).length !== 6) {
    throw Object.assign(new Error('A valid FEN is required.'), { statusCode: 400 });
  }
  let jobId = body.jobId;
  if (jobId === undefined || jobId === null || jobId === '') jobId = randomUUID();
  if (typeof jobId !== 'string' || !JOB_PATTERN.test(jobId)) {
    throw Object.assign(new Error('Invalid jobId.'), { statusCode: 400 });
  }
  if (body.level !== undefined && body.level !== 999) {
    throw Object.assign(new Error('This backend only serves Lv999.'), { statusCode: 400 });
  }
  let multiPv = 1;
  if (body.multiPv !== undefined) {
    if (!Number.isInteger(body.multiPv) || body.multiPv < 1 || body.multiPv > 8) {
      throw Object.assign(new Error('multiPv must be an integer from 1 to 8.'), { statusCode: 400 });
    }
    multiPv = body.multiPv;
  }
  return { fen, jobId, multiPv };
}

function resolveStatic(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const absolute = path.resolve(DIST, relative);
  if (absolute !== DIST && !absolute.startsWith(`${DIST}${path.sep}`)) return null;
  return absolute;
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed');
    return;
  }
  let absolute = resolveStatic(pathname);
  if (!absolute) {
    sendText(res, 400, 'Bad request');
    return;
  }
  if (!existsSync(absolute) || !statSync(absolute).isFile()) {
    // Only extension-less navigation falls back to the app shell.
    if (path.extname(pathname)) {
      sendText(res, 404, 'Not found');
      return;
    }
    absolute = path.join(DIST, 'index.html');
  }
  let stat;
  try {
    stat = statSync(absolute);
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  if (!stat.isFile()) {
    sendText(res, 404, 'Not found');
    return;
  }
  const ext = path.extname(absolute).toLowerCase();
  const headers = {
    'Content-Type': MIME.get(ext) || 'application/octet-stream',
    'Content-Length': stat.size,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...CROSS_ORIGIN_ISOLATION_HEADERS,
    // Hashed Vite assets can be cached; the HTML shell must always be fresh.
    'Cache-Control': ext === '.html' ? 'no-store' : absolute.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(absolute);
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 500, 'Read failed');
    else res.destroy();
  });
  stream.pipe(res);
}

console.log('[lv999] 正在检测 CPU 与内存并初始化原生完整版 Stockfish 19……');
const runtime = await createEngineRuntime();
const initialStatus = await runtime.status();
console.log(`[lv999] ${initialStatus.summary}`);
console.log(`[lv999] ${initialStatus.reason}`);
if (!initialStatus.available) console.error('[lv999] Lv999 当前不可用；Lv1–8 的浏览器引擎不受影响。');

const server = createServer(async (req, res) => {
  const method = req.method || 'GET';
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  const pathname = url.pathname;

  try {
    if (pathname === '/api/engine/status') {
      if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
      const status = await runtime.status();
      return sendJson(res, 200, status);
    }

    if (pathname === '/api/engine/move') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const body = await readJsonBody(req);
      const { fen, jobId, multiPv } = validateMoveRequest(body);
      if (!runtime.ready) return sendJson(res, 503, { error: 'Lv999 原生引擎当前不可用。', jobId });
      let clientGone = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientGone = true;
          runtime.cancel(jobId);
        }
      });
      try {
        const result = await runtime.findBestMove(fen, jobId, { multiPv });
        if (clientGone) return;
        return sendJson(res, 200, {
          ...result,
          engine: runtime.engineId,
          engineLabel: initialStatus.engineLabel,
          requestedMoveMs: initialStatus.timing.targetMoveMs,
        });
      } catch (error) {
        if (clientGone || error instanceof EngineCancelledError) return;
        return sendJson(res, 503, { error: error instanceof Error ? error.message : 'Lv999 引擎走子失败。', jobId });
      }
    }

    if (pathname === '/api/engine/cancel') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const body = await readJsonBody(req);
      const jobId = typeof body.jobId === 'string' && JOB_PATTERN.test(body.jobId) ? body.jobId : undefined;
      runtime.cancel(jobId);
      return sendJson(res, 200, { cancelled: jobId ?? 'all' });
    }

    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    return serveStatic(req, res, pathname);
  } catch (error) {
    const statusCode = Number(error?.statusCode) || 500;
    if (pathname.startsWith('/api/')) return sendJson(res, statusCode, { error: error instanceof Error ? error.message : 'Server error' });
    return sendText(res, statusCode, statusCode === 500 ? 'Server error' : 'Bad request');
  }
});

server.on('error', async (error) => {
  console.error(`[lv999] Preview server failed: ${error.message}`);
  await runtime.shutdown();
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[lv999] Preview ready at http://localhost:${PORT}/ (bound ${HOST}:${PORT})`);
});

let stopping = false;
async function stopGracefully(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[lv999] ${signal}: stopping native engine…`);
  server.close();
  await runtime.shutdown();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => void stopGracefully(signal));
}
