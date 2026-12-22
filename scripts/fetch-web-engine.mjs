/**
 * Fetch the full Stockfish.js 19 browser build used by online Lv999.
 *
 * Source: https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.1
 * License: GPL-3.0 (engine), see THIRD_PARTY_NOTICES.md.
 *
 * The ~95 MB files are intentionally not committed to Git. Run this once after
 * `npm ci`, then build/deploy as usual. Existing verified files are reused.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'public', 'engine');
const RELEASE = 'https://github.com/nmrugg/stockfish.js/releases/download/v19.0.1';
const ASSETS = [
  {
    file: 'stockfish-19.js',
    sha256: '623ee70a10d6dc202375127b49e2e1822635f9ab07693ae7be28e50a787f6218',
  },
  {
    file: 'stockfish-19.wasm',
    sha256: 'a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667',
  },
];
const force = process.argv.includes('--force');

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function download(asset) {
  const destination = path.join(OUTPUT_DIR, asset.file);
  if (!force && existsSync(destination) && await sha256(destination) === asset.sha256) {
    console.log(`[web-engine] ${asset.file} already verified`);
    return;
  }

  const temp = `${destination}.${randomUUID()}.download`;
  const hash = createHash('sha256');
  let received = 0;
  let nextReport = 16 * 1024 * 1024;
  const url = `${RELEASE}/${asset.file}`;
  console.log(`[web-engine] downloading ${asset.file} from ${url}`);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': '42-ans-chess-web-engine-fetch/1' },
      redirect: 'follow',
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const expected = Number(response.headers.get('content-length') || 0);
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        hash.update(chunk);
        received += chunk.length;
        if (received >= nextReport) {
          const percent = expected ? ` (${Math.floor((received / expected) * 100)}%)` : '';
          console.log(`[web-engine] ${asset.file}: ${(received / 1048576).toFixed(1)} MiB${percent}`);
          nextReport += 16 * 1024 * 1024;
        }
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temp, { flags: 'wx' }));

    const digest = hash.digest('hex');
    if (digest !== asset.sha256) {
      throw new Error(`SHA-256 mismatch: got ${digest}, expected ${asset.sha256}`);
    }
    await rename(temp, destination);
    console.log(`[web-engine] ${asset.file} verified (${(received / 1048576).toFixed(1)} MiB, SHA-256 ${digest})`);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

await mkdir(OUTPUT_DIR, { recursive: true });
for (const asset of ASSETS) await download(asset);
console.log('[web-engine] full browser engine assets are ready');
