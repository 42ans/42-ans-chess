import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testDir = mkdtempSync(path.join(os.tmpdir(), 'lv999-runtime-test-'));
process.env.LV999_TIMING_LOG = path.join(testDir, 'timing.jsonl');

const {
  HARDWARE_REQUIREMENT,
  HARD_STOP_MS,
  MOVE_TIME_MS,
  ROOT,
  STOCKFISH_BINARY,
  STOCKFISH_CONFIG,
  createEngineRuntime,
  detectHardware,
  isHardwareQualified,
  planStockfish,
} = await import('../server/engine-runtime.mjs');

let checks = 0;
async function check(name, run) {
  await run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const snapshot = (overrides = {}) => ({
  platform: 'win32',
  arch: 'x64',
  logicalProcessors: 22,
  totalMemoryMiB: 32_220,
  availableMemoryMiB: 13_077,
  ...overrides,
});

await check('Lv999 is one fixed native Stockfish 19 CPU configuration', () => {
  assert.equal(STOCKFISH_CONFIG.label, 'Stockfish 19 完整版');
  assert.equal(STOCKFISH_CONFIG.threads, 20);
  assert.equal(STOCKFISH_CONFIG.hashMiB, 4096);
  assert.equal(STOCKFISH_CONFIG.skillLevel, 20);
  assert.equal(STOCKFISH_CONFIG.uciLimitStrength, false);
  assert.equal(STOCKFISH_CONFIG.multiPv, 1);
  assert.equal(MOVE_TIME_MS, 4950);
  assert.equal(STOCKFISH_CONFIG.moveTimeMs, MOVE_TIME_MS);
  assert.equal(HARD_STOP_MS, 5500);
  const plan = planStockfish();
  assert.equal(plan.id, 'stockfish');
  assert.equal(plan.config.threads, 20);
  assert.equal(plan.config.hashMiB, 4096);
  assert.equal(plan.config.moveTimeMs, 4950);
});

await check('hardware gate follows fixed threads, hash memory and total RAM needs', () => {
  assert.equal(HARDWARE_REQUIREMENT.minLogicalProcessors, 20);
  assert.equal(HARDWARE_REQUIREMENT.minTotalMemoryMiB, 16 * 1024);
  assert.equal(HARDWARE_REQUIREMENT.minAvailableMemoryMiB, 6 * 1024);
  assert.equal(HARDWARE_REQUIREMENT.threads, 20);
  assert.equal(HARDWARE_REQUIREMENT.hashMiB, 4096);
  assert.equal(isHardwareQualified(snapshot()), true);
});

await check('hardware detection accepts the inclusive CPU and RAM boundary', () => {
  const hardware = detectHardware(() =>
    snapshot({ logicalProcessors: 20, totalMemoryMiB: 16_384, availableMemoryMiB: 6_144 }),
  );
  assert.equal(hardware.qualified, true);
  assert.equal(hardware.cpuQualified, true);
  assert.equal(hardware.totalMemoryQualified, true);
  assert.equal(hardware.availableMemoryQualified, true);
  assert.match(hardware.reason, /至少 20 个逻辑处理器、16 GiB 总内存，且启动时至少 6 GiB 可用内存/);
});

await check('hardware detection identifies each shortfall without blaming a GPU', () => {
  const cpuShort = detectHardware(() => snapshot({ logicalProcessors: 19 }));
  assert.equal(cpuShort.cpuQualified, false);
  assert.equal(cpuShort.qualified, false);
  assert.match(cpuShort.reason, /可用逻辑处理器 19 个，低于 20 线程配置所需/);

  const totalShort = detectHardware(() => snapshot({ totalMemoryMiB: 16_383 }));
  assert.equal(totalShort.totalMemoryQualified, false);
  assert.equal(totalShort.qualified, false);
  assert.match(totalShort.reason, /16383 MiB，低于最低 16384 MiB（16 GiB）/);

  const availableShort = detectHardware(() => snapshot({ availableMemoryMiB: 6_143 }));
  assert.equal(availableShort.availableMemoryQualified, false);
  assert.equal(availableShort.qualified, false);
  assert.match(availableShort.reason, /当前可用内存 6143 MiB，低于启动所需的 6144 MiB（6 GiB）/);
  assert.doesNotMatch(availableShort.reason, /显存|GPU|NVIDIA/);

  const unknown = detectHardware(() => ({}));
  assert.equal(unknown.logicalProcessors, 0);
  assert.equal(unknown.totalMemoryMiB, 0);
  assert.equal(unknown.availableMemoryMiB, 0);
  assert.equal(unknown.qualified, false);
});

const optionalBinary = STOCKFISH_BINARY;
if (existsSync(path.join(ROOT, 'vendor'))) {
  await check('optional vendor contains only the native Stockfish 19 binary directory', () => {
    assert.deepEqual(readdirSync(path.join(ROOT, 'vendor')), ['stockfish']);
    assert.equal(existsSync(optionalBinary), true);
    const files = readdirSync(path.join(ROOT, 'vendor', 'stockfish'));
    assert.equal(files.length >= 1, true);
    assert.equal(files.every((name) => /^stockfish/.test(name)), true);
  });
} else {
  console.log('skip - optional Lv999 Stockfish binary is not present');
}

const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

await check('an underpowered CPU/RAM device reports unavailable and refuses searches', async () => {
  const runtime = await createEngineRuntime({
    detectHardware: () =>
      snapshot({ logicalProcessors: 12, totalMemoryMiB: 8192, availableMemoryMiB: 4096 }),
  });
  const status = await runtime.status();
  assert.equal(status.available, false);
  assert.equal(status.ready, false);
  assert.equal(status.engine, null);
  assert.equal(status.hardware.qualified, false);
  assert.equal(status.requirements.minLogicalProcessors, 20);
  assert.equal(status.stockfish.available, false);
  assert.equal(status.stockfish.selected, false);
  assert.equal(status.timing.targetMoveMs, 4950);
  assert.equal(status.summary, 'Lv999：当前设备未达到 CPU 或内存要求');
  assert.equal(status.notice, '当前设备未达到 Lv999 的 CPU 或内存要求，请改用 Lv1–Lv8。');
  assert.match(status.reason, /未启动引擎或回退到其他引擎/);
  assert.doesNotMatch(status.reason, /显存|GPU|NVIDIA/);
  assert.equal(status.timing.stats.count, 0);
  await assert.rejects(
    runtime.findBestMove(startFen, 'underpowered-test'),
    /需要原生完整版 Stockfish 19、至少 20 个可用逻辑处理器、16 GiB 总内存/,
  );
  await runtime.shutdown();

  const records = readFileSync(process.env.LV999_TIMING_LOG, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(records.length, 1);
  assert.equal(records[0].type, 'session');
  assert.equal(records[0].engine, null);
  assert.equal(records[0].threads, 20);
  assert.equal(records[0].hashMiB, 4096);
});

if (existsSync(optionalBinary)) {
  await check('optional local full Stockfish starts with the exact ready configuration', async () => {
    const runtime = await createEngineRuntime({ detectHardware: () => snapshot() });
    try {
      const status = await runtime.status();
      assert.equal(status.available, true);
      assert.equal(status.ready, true);
      assert.equal(status.engine, 'stockfish');
      assert.equal(status.stockfish.threads, 20);
      assert.equal(status.stockfish.hashMiB, 4096);
      assert.equal(status.stockfish.skillLevel, 20);
      assert.equal(status.stockfish.uciLimitStrength, false);
      assert.equal(status.timing.targetMoveMs, 4950);
      assert.match(status.summary, /Stockfish 19 完整版 · 20 线程 · 4096 MiB 哈希 · 每步 4.95 秒/);
      assert.match(status.diagnostics.detectedEngineName, /^Stockfish 19\b/);
      assert.equal(status.notice, null);
    } finally {
      await runtime.shutdown();
    }
  });
} else {
  console.log('skip - optional local full Stockfish binary is not present');
}

rmSync(testDir, { recursive: true, force: true });
console.log(`\n${checks} engine-runtime checks passed`);
