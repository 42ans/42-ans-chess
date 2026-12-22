/**
 * Lv999 native-engine runtime.
 *
 * Policy:
 *  - Lv999 has exactly one engine configuration: Lc0 v0.32.1 on its NVIDIA
 *    CUDA12 backend with the Very Large BT4-it332 network. There is no second
 *    network, Stockfish fallback, or environment override.
 *  - The machine must expose an NVIDIA CUDA GPU whose total VRAM is at least
 *    3 GiB (3072 MiB). The threshold is inclusive; free VRAM and compute
 *    capability are not part of the gate. If no such GPU is present, Lv999
 *    stays unavailable. The browser shows its device-capability notice.
 *  - A qualified GPU still needs the optional Lc0 runtime and BT4 weights in
 *    vendor/. A missing/failed runtime also leaves Lv999 unavailable; it never
 *    switches to another engine or network.
 *  - A short warm-up search runs before the backend reports ready so the first
 *    user-visible move does not pay the CUDA weights/kernel initialisation cost.
 *  - Every real Lv999 search is recorded by the per-move timing monitor to
 *    stdout and to an append-only JSONL file. Search budget and watchdog values
 *    are unchanged: 8.2 s requested, stop at 9.6 s, force-kill 0.25 s later.
 *
 * Levels 1–8 do not come through here; they remain in the in-page WASM worker.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineCancelledError, EngineUnavailableError, UciEngine } from './uci-engine.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMING_LOG_FILE = process.env.LV999_TIMING_LOG?.trim() || path.join(ROOT, 'lv999-timing.jsonl');
const Lc0_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const MOVE_TIME_MS = 8_200;
export const HARD_STOP_MS = 9_600;
export const STOP_KILL_MS = 250;
export const MAX_MOVE_MS = 10_000;
export const LC0_WARMUP_MS = 1_000;
/** Startup allowance only: large weights and GPU kernels may load slowly on some filesystems. */
export const LC0_WARMUP_HARD_STOP_MS = 30_000;

export const GPU_QUALIFICATION = Object.freeze({
  minVramMiB: 3 * 1024,
  vendor: 'NVIDIA CUDA',
});

const LC0_DIR = path.join(ROOT, 'vendor', 'lc0');
export const LC0_BINARY = path.join(LC0_DIR, 'win-cuda12', 'lc0.exe');

/**
 * The only configured Lv999 network is Very Large BT4-it332. `minVramMiB` is
 * the product's inclusive gate (3 GiB / 3072 MiB), independent of currently
 * free VRAM. Runtime assets are optional and are not distributed in this
 * repository.
 * https://lczero.org/play/networks/bestnets/
 */
export const LC0_NETWORKS = Object.freeze([
  {
    id: 'BT4-it332',
    size: 'Very Large',
    label: 'Very Large · BT4-it332（1024×15，365 MB 权重）',
    file: 'BT4-1024x15x32h-swa-6147500-policytune-332.pb.gz',
    minVramMiB: GPU_QUALIFICATION.minVramMiB,
  },
]);

function parseNumber(value) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

function parseCompute(value) {
  const match = String(value).match(/^(\d+)\.(\d+)$/);
  if (!match) return null;
  return Number(`${match[1]}.${match[2]}`);
}

/** The Lv999 hardware gate is intentionally limited to the GPU's total VRAM. */
export function isGpuQualified(gpu) {
  return Boolean(gpu?.detected) && (gpu.memoryMiB ?? 0) >= GPU_QUALIFICATION.minVramMiB;
}

/**
 * Read the actual GPUs exported to WSL. nvidia-smi only reports NVIDIA GPUs;
 * an absent tool/device or a stale driver is a normal "Lv999 unavailable"
 * state, not a crash. `run` is injectable for deterministic threshold tests.
 */
export function detectGpu(run = spawnSync) {
  const query = run(
    'nvidia-smi',
    ['--query-gpu=name,memory.total,memory.free,compute_cap,driver_version', '--format=csv,noheader,nounits'],
    { encoding: 'utf8', timeout: 8_000, windowsHide: true },
  );
  if (query.error || query.status !== 0) {
    return {
      detected: false,
      queryError: query.error?.message || query.stderr?.trim() || `nvidia-smi exit ${query.status}`,
      qualified: false,
      reason: '未检测到可用的 NVIDIA CUDA GPU，当前设备不足以支持 Lv999。',
    };
  }
  const gpus = String(query.stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', total, free, compute, driver = ''] = line.split(',').map((part) => part.trim());
      const memoryMiB = Math.round(parseNumber(total) ?? 0);
      const freeMiB = Math.round(parseNumber(free) ?? 0);
      const computeCapability = parseCompute(compute);
      return { name, memoryMiB, freeMiB, computeCapability, driver };
    })
    .filter((gpu) => gpu.name && gpu.memoryMiB > 0);
  if (!gpus.length) {
    return {
      detected: false,
      queryError: 'nvidia-smi returned no GPU rows',
      qualified: false,
      reason: 'nvidia-smi 未返回可用 GPU，当前设备不足以支持 Lv999。',
    };
  }
  // Any one qualifying card is enough. Prefer the largest VRAM, then the
  // higher compute capability, instead of letting compute order hide a card
  // that meets the memory requirement.
  gpus.sort((a, b) => b.memoryMiB - a.memoryMiB || (b.computeCapability ?? 0) - (a.computeCapability ?? 0));
  const best = gpus[0];
  const qualified = isGpuQualified({ detected: true, memoryMiB: best.memoryMiB });
  const reason = qualified
    ? `${best.name}（${best.memoryMiB} MiB 显存）达到 ${GPU_QUALIFICATION.minVramMiB} MiB（3 GiB）显存门槛，可使用 Lv999 的 BT4。`
    : `${best.name} 仅 ${best.memoryMiB} MiB 显存，低于 Lv999 所需的 ${GPU_QUALIFICATION.minVramMiB} MiB（3 GiB）。`;
  return {
    detected: true,
    name: best.name,
    vendor: 'NVIDIA',
    memoryMiB: best.memoryMiB,
    freeMiB: best.freeMiB,
    computeCapability: best.computeCapability,
    driver: best.driver,
    gpuCount: gpus.length,
    qualified,
    reason,
  };
}

/** Convert an ext4 path to what the Windows CUDA build of Lc0 understands under WSL interop. */
function windowsPathForLc0(linuxPath) {
  if (!process.env.WSL_DISTRO_NAME) return linuxPath;
  return `\\\\wsl.localhost\\${process.env.WSL_DISTRO_NAME}${linuxPath.replaceAll('/', '\\')}`;
}

export function chooseLc0Network(gpu) {
  if (!gpu?.detected) return null;
  const vram = gpu.memoryMiB ?? 0;
  for (const network of LC0_NETWORKS) {
    const absolutePath = path.join(LC0_DIR, 'weights', network.file);
    if (vram >= network.minVramMiB && existsSync(absolutePath)) {
      return { ...network, absolutePath };
    }
  }
  return null;
}

export function planLc0(gpu) {
  const network = chooseLc0Network(gpu);
  if (!network) return null;
  const logicalCpus = os.cpus()?.length ?? 2;
  const threads = Math.max(2, Math.min(8, Math.floor(logicalCpus / 2)));
  return {
    id: 'lc0',
    engineLabel: 'Lc0 v0.32.1',
    backendLabel: '原生 Windows CUDA12（WSL GPU 直通）',
    config: {
      backend: 'cuda-auto',
      network: network.id,
      size: network.size,
      networkLabel: network.label,
      networkFile: network.absolutePath,
      minVramMiB: network.minVramMiB,
      threads,
      minibatchSize: 'auto',
      smartPruningFactor: 0,
      moveTimeMs: MOVE_TIME_MS,
      hardStopMs: HARD_STOP_MS,
      maxMoveMs: MAX_MOVE_MS,
    },
  };
}

function buildLc0Engine(plan, onSearchEvent) {
  const { config } = plan;
  return new UciEngine({
    id: 'lc0',
    command: LC0_BINARY,
    args: [`--weights=${windowsPathForLc0(config.networkFile)}`],
    cwd: path.dirname(LC0_BINARY),
    initOptions: [
      'setoption name Ponder value false',
      'setoption name MultiPV value 1',
      `setoption name Backend value ${config.backend}`,
      `setoption name Threads value ${config.threads}`,
      `setoption name SmartPruningFactor value ${config.smartPruningFactor}`,
      'setoption name MinibatchSize value 0',
    ],
    readyTimeoutMs: 180_000,
    hardStopMs: HARD_STOP_MS,
    stopKillMs: STOP_KILL_MS,
    onLine: process.env.LV999_DEBUG === '1' ? (line) => process.stderr.write(`[lc0] ${line}\n`) : undefined,
    onSearchEvent,
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** `options.detectGpu` is an optional test seam; production always probes nvidia-smi. */
export async function createEngineRuntime(options = {}) {
  const gpu = (options.detectGpu ?? detectGpu)();
  const notes = [];
  let unavailableNotice = 'Lv999 原生引擎当前不可用，请改用 Lv1–Lv8。';
  let engine = null;
  let selected = null;
  let plan = null;
  const runId = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const monitor = {
    seq: 0,
    count: 0,
    totalMs: 0,
    minMs: null,
    maxMs: null,
    overBudgetCount: 0,
    watchdogStopCount: 0,
    cancelledCount: 0,
    errorCount: 0,
    recent: [],
  };
  const activeJobs = new Map();

  function appendRecord(record) {
    try {
      appendFileSync(TIMING_LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
    } catch (error) {
      console.error(`[lv999][timing] 无法写入监测日志：${errorMessage(error)}`);
    }
  }

  function onSearchEvent(event) {
    if (!event || event.jobId === 'warmup') return;
    if (event.type === 'start') {
      activeJobs.set(event.jobId, event);
      return;
    }
    if (event.type !== 'finish') return;
    const started = activeJobs.get(event.jobId);
    activeJobs.delete(event.jobId);
    if (!started) return;
    const elapsedMs = Math.max(0, Math.round(event.elapsedMs));
    const outcome = event.outcome ?? 'error';
    const overBudget = elapsedMs > MOVE_TIME_MS;
    const watchdogTriggered = event.stopReason === 'hard-timeout' || elapsedMs >= HARD_STOP_MS;
    if (outcome === 'ok') {
      monitor.count += 1;
      monitor.totalMs += elapsedMs;
      monitor.minMs = monitor.minMs === null ? elapsedMs : Math.min(monitor.minMs, elapsedMs);
      monitor.maxMs = monitor.maxMs === null ? elapsedMs : Math.max(monitor.maxMs, elapsedMs);
      if (overBudget) monitor.overBudgetCount += 1;
      if (watchdogTriggered) monitor.watchdogStopCount += 1;
    } else if (outcome === 'cancelled') {
      monitor.cancelledCount += 1;
    } else {
      monitor.errorCount += 1;
    }
    const sample = {
      seq: ++monitor.seq,
      at: event.finishedAt || new Date().toISOString(),
      runId,
      engine: selected ?? event.engine ?? null,
      network: plan?.config?.network ?? null,
      outcome,
      elapsedMs,
      budgetMs: MOVE_TIME_MS,
      overBudget,
      watchdogTriggered,
      stopReason: event.stopReason || 'bestmove',
      move: event.move || null,
      depth: event.depth ?? null,
      nodes: event.nodes ?? null,
      nps: event.nps ?? null,
    };
    monitor.recent.push(sample);
    if (monitor.recent.length > 50) monitor.recent.shift();
    appendRecord({
      type: 'move',
      ...sample,
      jobId: event.jobId,
      fen: started.fen,
      movetimeMs: started.movetimeMs,
      startedAt: started.startedAtWall,
      error: event.error || undefined,
    });
    const flag = outcome === 'ok'
      ? `${overBudget ? '超预算' : '正常'}${watchdogTriggered ? '·看门狗已触发' : ''}`
      : outcome === 'cancelled' ? '已取消' : '失败';
    console.log(
      `[lv999][timing] #${sample.seq} ${outcome} ${flag} move=${sample.move ?? '-'} elapsed=${elapsedMs}ms budget=${MOVE_TIME_MS}ms depth=${sample.depth ?? '-'} nodes=${sample.nodes ?? '-'} network=${sample.network ?? '-'}`,
    );
  }

  function timingStats() {
    return {
      count: monitor.count,
      averageMs: monitor.count ? Math.round(monitor.totalMs / monitor.count) : null,
      minMs: monitor.minMs,
      maxMs: monitor.maxMs,
      overBudgetCount: monitor.overBudgetCount,
      watchdogStopCount: monitor.watchdogStopCount,
      cancelledCount: monitor.cancelledCount,
      errorCount: monitor.errorCount,
      last: monitor.recent.at(-1) ?? null,
    };
  }

  // Lv999 is BT4-only. No other engine or network is loaded on failure.
  if (!gpu.qualified) {
    notes.push('当前设备没有达到 Lv999 显存门槛的 NVIDIA CUDA 显卡。');
    unavailableNotice = '当前设备不足以支持 Lv999 展开';
  } else if (!existsSync(LC0_BINARY)) {
    notes.push('缺少 Lv999 所需的 Lc0 CUDA 运行时。');
  } else {
    const lc0Plan = planLc0(gpu);
    if (!lc0Plan) {
      notes.push('缺少 Lv999 所需的 BT4 权重文件。');
    } else {
      const candidate = buildLc0Engine(lc0Plan, onSearchEvent);
      try {
        await candidate.start();
        // Lc0 reports readyok before lazily initialising CUDA weights/kernels.
        // Warm it up here so the first user-visible move gets the full budget.
        await candidate.search(Lc0_START_FEN, {
          jobId: 'warmup',
          movetimeMs: LC0_WARMUP_MS,
          hardStopMs: LC0_WARMUP_HARD_STOP_MS,
        });
        engine = candidate;
        selected = 'lc0';
        plan = lc0Plan;
      } catch (error) {
        notes.push(`BT4 未能启动或预热（${errorMessage(error)}），Lv999 保持不可用。`);
        await candidate.shutdown();
      }
    }
  }

  const decision = selected === 'lc0'
    ? 'Lv999 仅使用 BT4。'
    : gpu.qualified
      ? 'Lv999 当前不可用，未改用其他引擎或网络。'
      : '当前设备不足以支持 Lv999，未改用其他引擎或网络。';
  const reason = [gpu.reason, decision, ...notes].filter(Boolean).join(' ');

  let stopping = false;

  async function status() {
    const nodeMemoryMiB = Math.round(process.memoryUsage().rss / 1024 / 1024);
    return {
      level: 999,
      ready: Boolean(engine?.ready) && !stopping,
      available: Boolean(engine?.ready) && !stopping,
      engine: selected,
      engineLabel: plan?.engineLabel ?? '不可用',
      backendLabel: plan?.backendLabel ?? '',
      selectedBy: 'auto',
      reason,
      notice:
        Boolean(engine?.ready) && !stopping
          ? null
          : stopping
            ? 'Lv999 服务正在停止。'
            : unavailableNotice,
      gpu,
      gpuPolicy: GPU_QUALIFICATION,
      timing: {
        targetMoveMs: MOVE_TIME_MS,
        averageTargetMs: 8_000,
        hardStopMs: HARD_STOP_MS,
        killAfterMs: HARD_STOP_MS + STOP_KILL_MS,
        maxMoveMs: MAX_MOVE_MS,
        monitoring: true,
        logFile: TIMING_LOG_FILE,
        stats: timingStats(),
        recent: monitor.recent.slice(-20),
      },
      lc0: setLc0Status(gpu, selected === 'lc0' ? plan : null),
      diagnostics: {
        nodeMemoryMiB,
        detectedEngineName: engine?.detectedName || undefined,
        error: engine ? undefined : notes.at(-1),
        source: '自动检测',
      },
      summary: buildSummary(selected, plan, gpu),
    };
  }

  appendRecord({
    type: 'session',
    runId,
    at: new Date().toISOString(),
    engine: selected,
    engineLabel: plan?.engineLabel ?? null,
    network: plan?.config?.network ?? null,
    summary: await status().then((snapshot) => snapshot.summary),
  });

  return {
    get engineId() {
      return selected;
    },
    get ready() {
      return Boolean(engine?.ready) && !stopping;
    },
    status,
    async findBestMove(fen, jobId, options = {}) {
      if (stopping || !engine) throw new EngineUnavailableError('Lv999 当前不可用：仅支持满足显存要求的 NVIDIA CUDA 显卡与 BT4。');
      return engine.search(fen, {
        jobId,
        movetimeMs: MOVE_TIME_MS,
        hardStopMs: HARD_STOP_MS,
        multiPv: options.multiPv ?? 1,
      });
    },
    cancel(jobId) {
      engine?.cancel(jobId);
    },
    async shutdown() {
      stopping = true;
      await engine?.shutdown();
    },
  };
}

function setLc0Status(gpu, activePlan) {
  const plan = activePlan ?? planLc0(gpu);
  const available = Boolean(plan) && existsSync(LC0_BINARY);
  if (plan) {
    const { absolutePath: _omit, ...publicNetwork } = plan.config;
    return {
      available,
      selected: Boolean(activePlan),
      ...publicNetwork,
      networkFile: path.basename(plan.config.networkFile),
    };
  }
  return {
    available,
    selected: false,
    reason: '未检测到显存不低于 3 GiB 的 NVIDIA CUDA GPU，或缺少 BT4 权重。',
  };
}

function buildSummary(engineId, plan, gpu) {
  if (engineId === 'lc0' && plan) {
    return `Lv999：Lc0 GPU · ${plan.config.size} ${plan.config.network} 网络 · ${plan.config.threads} 线程 · 每步上限 ${(MOVE_TIME_MS / 1000).toFixed(1)} 秒`;
  }
  return gpu.qualified ? 'Lv999：BT4 当前不可用' : 'Lv999：当前设备不足以支持';
}

export { EngineCancelledError };
