import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WEB_LV999_CONFIG,
  WEB_LV999_HARDWARE_REQUIREMENT,
  WEB_LV999_CPU_UNSUPPORTED_MESSAGE,
  WEB_LV999_DEVICE_UNSUPPORTED_MESSAGE,
  WEB_LV999_LOAD_FAILED_MESSAGE,
  WEB_LV999_LOAD_TIMEOUT_MESSAGE,
  WEB_LV999_PERFORMANCE_UNKNOWN_MESSAGE,
  WEB_LV999_UNSUPPORTED_MESSAGE,
  checkWebLv999Support,
  parseWebLv999DownloadProgress,
  webLv999FailureMessage,
} from '../src/web-lv999-core.ts';
import { lv999WebLoadingMessage } from '../src/lv999-notice.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const environment = (overrides = {}) => ({
  crossOriginIsolated: true,
  sharedArrayBuffer: true,
  webAssembly: true,
  workers: true,
  logicalProcessors: 22,
  deviceMemoryGiB: 32,
  ...overrides,
});

check('online Lv999 mirrors the fixed full-strength Stockfish configuration', () => {
  assert.deepEqual(WEB_LV999_CONFIG, {
    engineLabel: 'Stockfish 19 完整网页版',
    detectedName: 'Stockfish 19 WASM Multithreaded',
    threads: 20,
    hashMiB: 4096,
    skillLevel: 20,
    uciLimitStrength: false,
    multiPv: 1,
    moveTimeMs: 4950,
  });
  assert.equal(WEB_LV999_HARDWARE_REQUIREMENT.minLogicalProcessors, 20);
  assert.equal(WEB_LV999_HARDWARE_REQUIREMENT.minMemoryGiB, 16);
});

check('browser engine requires cross-origin isolation and multithreaded WebAssembly', () => {
  assert.deepEqual(checkWebLv999Support(environment()), { eligible: true });
  for (const key of ['crossOriginIsolated', 'sharedArrayBuffer', 'webAssembly', 'workers']) {
    const result = checkWebLv999Support(environment({ [key]: false }));
    assert.equal(result.eligible, false, key);
    assert.equal(result.notice, WEB_LV999_UNSUPPORTED_MESSAGE);
  }
  assert.equal(
    WEB_LV999_UNSUPPORTED_MESSAGE,
    '当前浏览器版本不支持展开 Lv999 所需的多线程引擎，请使用新版桌面 Chrome 或 Edge，或改用 Lv1–Lv8',
  );
});

check('browser hardware gates include the exact CPU and memory boundaries', () => {
  assert.equal(checkWebLv999Support(environment({ logicalProcessors: 20, deviceMemoryGiB: 16 })).eligible, true);

  const cpuShort = checkWebLv999Support(environment({ logicalProcessors: 19 }));
  assert.equal(cpuShort.eligible, false);
  assert.equal(cpuShort.notice, '当前浏览器逻辑处理器不足，不支持展开 Lv999，请改用 Lv1–Lv8');
  assert.equal(cpuShort.notice, WEB_LV999_CPU_UNSUPPORTED_MESSAGE);

  const memoryShort = checkWebLv999Support(environment({ deviceMemoryGiB: 15 }));
  assert.equal(memoryShort.eligible, false);
  assert.equal(memoryShort.notice, '当前设备性能不支持展开 Lv999，请改用 Lv1–Lv8');
  assert.equal(memoryShort.notice, WEB_LV999_DEVICE_UNSUPPORTED_MESSAGE);

  const memoryUnknown = checkWebLv999Support(environment({ deviceMemoryGiB: null }));
  assert.equal(memoryUnknown.eligible, false);
  assert.equal(memoryUnknown.notice, '当前浏览器无法检测设备性能，请改用 Lv1–Lv8');
  assert.equal(memoryUnknown.notice, WEB_LV999_PERFORMANCE_UNKNOWN_MESSAGE);

  const missingCpu = checkWebLv999Support(environment({ logicalProcessors: Number.NaN }));
  assert.equal(missingCpu.eligible, false);
  assert.equal(missingCpu.notice, WEB_LV999_CPU_UNSUPPORTED_MESSAGE);

  for (const notice of [cpuShort.notice, memoryShort.notice, memoryUnknown.notice]) {
    assert.doesNotMatch(notice, /显存|GPU|NVIDIA|CUDA/);
  }
});

check('loading copy carries the live percentage and failure copy does not blame hardware for network errors', () => {
  assert.equal(lv999WebLoadingMessage(0), '加载中：Lv999 正在展开...0%');
  assert.equal(lv999WebLoadingMessage(42.9), '加载中：Lv999 正在展开...42%');
  assert.equal(lv999WebLoadingMessage(99), '加载中：Lv999 正在展开...99%');
  assert.equal(lv999WebLoadingMessage(100), '加载中：Lv999 正在展开...99%');
  assert.equal(lv999WebLoadingMessage(-8), '加载中：Lv999 正在展开...0%');
  assert.equal(lv999WebLoadingMessage(180), '加载中：Lv999 正在展开...99%');
  assert.equal(lv999WebLoadingMessage(Number.NaN), '加载中：Lv999 正在展开...0%');
  assert.equal(webLv999FailureMessage(new Error('Failed to fetch')), WEB_LV999_LOAD_FAILED_MESSAGE);
  assert.equal(WEB_LV999_LOAD_FAILED_MESSAGE, 'Lv999 展开失败，请检查网络后刷新页面重试，或改用 Lv1–Lv8');
  assert.equal(WEB_LV999_LOAD_TIMEOUT_MESSAGE, 'Lv999 展开超时，请检查网络后刷新页面重试');
  assert.equal(webLv999FailureMessage(new Error(WEB_LV999_LOAD_TIMEOUT_MESSAGE)), WEB_LV999_LOAD_TIMEOUT_MESSAGE);
  assert.doesNotMatch(WEB_LV999_LOAD_FAILED_MESSAGE, /CPU|内存不足/);
  const cpuMessage = checkWebLv999Support(environment({ logicalProcessors: 8 })).notice;
  assert.equal(webLv999FailureMessage(new Error(cpuMessage)), cpuMessage);
});

check('Stockfish.js download progress is parsed from real loaded bytes with safe bounds', () => {
  assert.deepEqual(
    parseWebLv999DownloadProgress({
      loaded: 26_500_000,
      total: 99_076_105,
      percent: 26_500_000 / 99_076_105,
      speedText: '1.0 MB/s',
    }),
    { loadedBytes: 26_500_000, totalBytes: 99_076_105, percent: 26 },
  );
  assert.deepEqual(
    parseWebLv999DownloadProgress({ loaded: 99_076_105, total: 99_076_105, percent: 1 }),
    { loadedBytes: 99_076_105, totalBytes: 99_076_105, percent: 100 },
  );
  assert.equal(parseWebLv999DownloadProgress({ loaded: 200, total: 100, percent: 2 })?.percent, 100);
  assert.equal(parseWebLv999DownloadProgress({ loaded: 200, total: 100, percent: 2 })?.loadedBytes, 100);
  for (const invalid of [
    null,
    'not progress',
    [],
    {},
    { loaded: -1, total: 100, percent: 0.5 },
    { loaded: 0, total: 0, percent: 0 },
    { loaded: 1, total: 100, percent: Number.NaN },
    { loaded: '1', total: 100, percent: 0.1 },
  ]) {
    assert.equal(parseWebLv999DownloadProgress(invalid), null);
  }
});

const jsAsset = path.join(root, 'public', 'engine', 'stockfish-19.js');
const wasmAsset = path.join(root, 'public', 'engine', 'stockfish-19.wasm');
if (existsSync(jsAsset) && existsSync(wasmAsset)) {
  check('optional full browser assets are the pinned Stockfish.js 19.0.1 build', () => {
    const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    assert.equal(digest(jsAsset), '623ee70a10d6dc202375127b49e2e1822635f9ab07693ae7be28e50a787f6218');
    assert.equal(digest(wasmAsset), 'a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667');
    assert.equal(readFileSync(jsAsset, 'utf8').includes('Stockfish.js 19'), true);
  });
} else {
  console.log('skip - optional full browser engine assets are not present (run npm run fetch:web-engine)');
}

console.log(`\n${checks} web-lv999 checks passed`);
