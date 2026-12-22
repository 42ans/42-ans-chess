import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testDir = mkdtempSync(path.join(os.tmpdir(), 'lv999-runtime-test-'));
process.env.LV999_TIMING_LOG = path.join(testDir, 'timing.jsonl');

const {
  GPU_QUALIFICATION,
  LC0_NETWORKS,
  ROOT,
  chooseLc0Network,
  createEngineRuntime,
  detectGpu,
  isGpuQualified,
} = await import('../server/engine-runtime.mjs');

let checks = 0;
async function check(name, run) {
  await run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const probe = (stdout, status = 0, stderr = '') => () => ({ status, stdout, stderr });

await check('Lv999 policy is BT4-only with an inclusive 3 GiB total-VRAM tier', () => {
  assert.equal(GPU_QUALIFICATION.minVramMiB, 3 * 1024);
  assert.equal(GPU_QUALIFICATION.vendor, 'NVIDIA CUDA');
  assert.deepEqual(LC0_NETWORKS.map((network) => network.id), ['BT4-it332']);
  assert.equal(LC0_NETWORKS[0].file, 'BT4-1024x15x32h-swa-6147500-policytune-332.pb.gz');
  assert.equal(LC0_NETWORKS[0].minVramMiB, 3072);
});

const optionalWeights = path.join(ROOT, 'vendor', 'lc0', 'weights', LC0_NETWORKS[0].file);
if (existsSync(path.join(ROOT, 'vendor'))) {
  await check('optional vendor contains only the BT4 network and no native Stockfish fallback', () => {
    assert.deepEqual(readdirSync(path.join(ROOT, 'vendor')), ['lc0']);
    const nets = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.pb.gz')) nets.push(path.relative(path.join(ROOT, 'vendor'), full));
      }
    };
    walk(path.join(ROOT, 'vendor'));
    assert.deepEqual(nets, [path.join('lc0', 'weights', LC0_NETWORKS[0].file)]);
    assert.equal(existsSync(path.join(ROOT, 'vendor', 'stockfish')), false);
  });
} else {
  console.log('skip - optional Lv999 runtime assets are not present');
}

await check('qualification uses total VRAM and accepts exactly 3072 MiB', () => {
  assert.equal(isGpuQualified({ detected: true, memoryMiB: 3072, freeMiB: 64, computeCapability: 1 }), true);
  assert.equal(isGpuQualified({ detected: true, memoryMiB: 3071, freeMiB: 3071, computeCapability: 12 }), false);
  assert.equal(isGpuQualified({ detected: false, memoryMiB: 24_576 }), false);
  assert.equal(isGpuQualified(null), false);
  assert.equal(chooseLc0Network({ detected: true, memoryMiB: 3072 })?.id ?? null, existsSync(optionalWeights) ? 'BT4-it332' : null);
  assert.equal(chooseLc0Network({ detected: true, memoryMiB: 3071 }), null);
  assert.equal(chooseLc0Network({ detected: false, memoryMiB: 24_576 }), null);
});

await check('detectGpu accepts a 3072 MiB card even when very little VRAM is free', () => {
  const gpu = detectGpu(probe('NVIDIA Test Card, 3072, 64, 8.6, 550.00\n'));
  assert.equal(gpu.detected, true);
  assert.equal(gpu.name, 'NVIDIA Test Card');
  assert.equal(gpu.memoryMiB, 3072);
  assert.equal(gpu.freeMiB, 64);
  assert.equal(gpu.qualified, true);
  assert.match(gpu.reason, /3072 MiB（3 GiB）显存门槛/);
});

await check('detectGpu rejects 3071 MiB and absent GPUs without throwing', () => {
  const small = detectGpu(probe('NVIDIA Tiny, 2048, 1900, 8.6, 550.00\nNVIDIA JustShort, 3071, 2900, 8.9, 550.00\n'));
  assert.equal(small.name, 'NVIDIA JustShort');
  assert.equal(small.memoryMiB, 3071);
  assert.equal(small.qualified, false);
  assert.match(small.reason, /低于 Lv999 所需的 3072 MiB/);

  const missing = detectGpu(probe('', 1, 'nvidia-smi: not found'));
  assert.equal(missing.detected, false);
  assert.equal(missing.qualified, false);
  assert.match(missing.reason, /当前设备不足以支持 Lv999/);

  const empty = detectGpu(probe('\n'));
  assert.equal(empty.detected, false);
  assert.equal(empty.qualified, false);
});

await check('detectGpu finds a qualifying card regardless of compute ordering or position', () => {
  const output = [
    'NVIDIA Fast Small, 2048, 1800, 9.0, 550.00',
    'NVIDIA Test Mid, 4096, 3781, 8.6, 550.00',
    'NVIDIA Older Large, 6144, 5000, 7.5, 550.00',
  ].join('\n');
  const gpu = detectGpu(probe(`${output}\n`));
  assert.equal(gpu.name, 'NVIDIA Older Large');
  assert.equal(gpu.memoryMiB, 6144);
  assert.equal(gpu.gpuCount, 3);
  assert.equal(gpu.qualified, true);
});

await check('an underpowered device reports Lv999 unavailable and refuses searches', async () => {
  const runtime = await createEngineRuntime({
    detectGpu: () => ({ detected: true, name: 'NVIDIA Tiny', memoryMiB: 2048, freeMiB: 1900, qualified: false, reason: 'test' }),
  });
  const status = await runtime.status();
  assert.equal(status.available, false);
  assert.equal(status.ready, false);
  assert.equal(status.engine, null);
  assert.equal(status.lc0.available, false);
  assert.equal(status.lc0.selected, false);
  assert.equal(status.summary, 'Lv999：当前设备不足以支持');
  assert.equal(status.notice, '当前设备不足以支持 Lv999 展开');
  assert.match(status.reason, /当前设备不足以支持 Lv999，未改用其他引擎或网络/);
  assert.equal(status.timing.stats.count, 0);
  await assert.rejects(
    runtime.findBestMove('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'underpowered-test'),
    /仅支持满足显存要求的 NVIDIA CUDA 显卡与 BT4/,
  );
  await runtime.shutdown();

  const records = readFileSync(process.env.LV999_TIMING_LOG, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(records.length, 1);
  assert.equal(records[0].type, 'session');
  assert.equal(records[0].engine, null);
  assert.equal(records[0].network, null);
});

rmSync(testDir, { recursive: true, force: true });
console.log(`\n${checks} engine-runtime checks passed`);
