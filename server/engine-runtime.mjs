/**
 * Lv999 native-engine runtime: official full Stockfish 19 on the player's CPU.
 *
 * Policy:
 *  - Lv999 has exactly one configuration: Stockfish 19 full NNUE, Skill 20,
 *    UCI_LimitStrength=false, MultiPV=1, 20 worker threads, 4096 MiB hash and
 *    `go movetime 4950`. There is no GPU backend, network selector, weaker
 *    fallback or environment override of these engine settings.
 *  - The local machine must expose at least 20 logical processors so the fixed
 *    20-thread configuration is not oversubscribed. It must have at least
 *    16 GiB total RAM and at least 6 GiB currently available at startup.
 *    Measured engine RSS at this configuration is about 4.9 GiB (4.87 GiB);
 *    the additional headroom covers Node, the browser, the OS and hash growth.
 *  - A qualifying machine still needs the optional upstream Stockfish binary
 *    at vendor/stockfish/. Missing/broken runtime leaves Lv999 unavailable; it
 *    never silently changes tier or substitutes a weaker browser engine.
 *  - The native process starts with a tiny warm-up search, then every real
 *    move is recorded to stdout and the append-only timing log. The watchdog
 *    only intervenes if a search does not return after the 4.95 s target.
 *
 * Levels 1–8 do not come here; they remain in the in-page WASM worker.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineCancelledError, EngineUnavailableError, UciEngine } from './uci-engine.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMING_LOG_FILE = process.env.LV999_TIMING_LOG?.trim() || path.join(ROOT, 'lv999-timing.jsonl');
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MIB = 1024 * 1024;

/** Engine configuration: the single Lv999 definition. */
export const STOCKFISH_CONFIG = Object.freeze({
  id: 'stockfish',
  label: 'Stockfish 19 完整版',
  threads: 20,
  hashMiB: 4096,
  skillLevel: 20,
  uciLimitStrength: false,
  multiPv: 1,
  moveTimeMs: 4950,
});

/**
 * Hardware gate. The fixed configuration uses 20 threads and a 4096 MiB
 * transposition table. The full NNUE process measured about 4987 MiB RSS while
 * searching with those settings. Requiring 16 GiB total RAM leaves useful
 * room for Windows/browser/Node, and requiring 6 GiB available at startup
 * prevents launching when the engine cannot fit without heavy swapping.
 */
export const HARDWARE_REQUIREMENT = Object.freeze({
  minLogicalProcessors: 20,
  minTotalMemoryMiB: 16 * 1024,
  minAvailableMemoryMiB: 6 * 1024,
  threads: STOCKFISH_CONFIG.threads,
  hashMiB: STOCKFISH_CONFIG.hashMiB,
});

export const MOVE_TIME_MS = STOCKFISH_CONFIG.moveTimeMs;
/** Send UCI stop only if the fixed-time search has clearly failed to return. */
export const HARD_STOP_MS = 5_500;
export const STOP_KILL_MS = 500;
export const MAX_MOVE_MS = HARD_STOP_MS + STOP_KILL_MS;
export const STOCKFISH_WARMUP_MS = 100;
export const STOCKFISH_WARMUP_HARD_STOP_MS = 5_000;

function stockfishBinaryName() {
  if (process.platform === 'win32') return 'stockfish.exe';
  if (process.platform === 'linux') return 'stockfish-linux-x86-64-universal';
  return 'stockfish';
}

/** Optional upstream binary location. `LV999_STOCKFISH_PATH` is for nonstandard local installs only. */
export const STOCKFISH_BINARY =
  process.env.LV999_STOCKFISH_PATH?.trim() || path.join(ROOT, 'vendor', 'stockfish', stockfishBinaryName());

function defaultHardwareSnapshot() {
  return {
    platform: process.platform,
    arch: process.arch,
    logicalProcessors:
      typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length,
    totalMemoryMiB: Math.floor(os.totalmem() / MIB),
    availableMemoryMiB: Math.floor(os.freemem() / MIB),
  };
}

/**
 * Inspect real CPU/RAM resources. `readSnapshot` is injectable for deterministic
 * threshold tests; production always reads the local operating system.
 */
export function detectHardware(readSnapshot = defaultHardwareSnapshot) {
  const snapshot = readSnapshot() ?? {};
  const platform = typeof snapshot.platform === 'string' ? snapshot.platform : process.platform;
  const arch = typeof snapshot.arch === 'string' ? snapshot.arch : process.arch;
  const logicalProcessors = Number.isFinite(snapshot.logicalProcessors)
    ? Math.max(0, Math.floor(snapshot.logicalProcessors))
    : 0;
  const totalMemoryMiB = Number.isFinite(snapshot.totalMemoryMiB)
    ? Math.max(0, Math.floor(snapshot.totalMemoryMiB))
    : 0;
  const availableMemoryMiB = Number.isFinite(snapshot.availableMemoryMiB)
    ? Math.max(0, Math.floor(snapshot.availableMemoryMiB))
    : 0;

  const cpuQualified = logicalProcessors >= HARDWARE_REQUIREMENT.minLogicalProcessors;
  const totalMemoryQualified = totalMemoryMiB >= HARDWARE_REQUIREMENT.minTotalMemoryMiB;
  const availableMemoryQualified = availableMemoryMiB >= HARDWARE_REQUIREMENT.minAvailableMemoryMiB;
  const qualified = cpuQualified && totalMemoryQualified && availableMemoryQualified;
  const unmet = [];
  if (!cpuQualified) {
    unmet.push(
      `可用逻辑处理器 ${logicalProcessors} 个，低于 20 线程配置所需的 ${HARDWARE_REQUIREMENT.minLogicalProcessors} 个`,
    );
  }
  if (!totalMemoryQualified) {
    unmet.push(
      `总内存 ${totalMemoryMiB} MiB，低于最低 ${HARDWARE_REQUIREMENT.minTotalMemoryMiB} MiB（16 GiB）`,
    );
  }
  if (!availableMemoryQualified) {
    unmet.push(
      `当前可用内存 ${availableMemoryMiB} MiB，低于启动所需的 ${HARDWARE_REQUIREMENT.minAvailableMemoryMiB} MiB（6 GiB）；请关闭占用内存的程序后重试`,
    );
  }
  const reason = qualified
    ? `检测到 ${logicalProcessors} 个可用逻辑处理器、${totalMemoryMiB} MiB 总内存（当前可用 ${availableMemoryMiB} MiB），达到 Lv999 要求：至少 20 个逻辑处理器、16 GiB 总内存，且启动时至少 6 GiB 可用内存。`
    : `当前设备未达到 Lv999 硬件要求：${unmet.join('；')}。`;
  return {
    platform,
    arch,
    logicalProcessors,
    totalMemoryMiB,
    availableMemoryMiB,
    cpuQualified,
    totalMemoryQualified,
    availableMemoryQualified,
    qualified,
    reason,
  };
}

export function isHardwareQualified(snapshot) {
  return (
    Number(snapshot?.logicalProcessors) >= HARDWARE_REQUIREMENT.minLogicalProcessors &&
    Number(snapshot?.totalMemoryMiB) >= HARDWARE_REQUIREMENT.minTotalMemoryMiB &&
    Number(snapshot?.availableMemoryMiB) >= HARDWARE_REQUIREMENT.minAvailableMemoryMiB
  );
}

export function planStockfish() {
  return {
    id: STOCKFISH_CONFIG.id,
    engineLabel: STOCKFISH_CONFIG.label,
    backendLabel: `原生 CPU（${process.platform === 'win32' ? 'Windows' : process.platform === 'linux' ? 'Linux/WSL' : process.platform} x86-64）`,
    config: {
      threads: STOCKFISH_CONFIG.threads,
      hashMiB: STOCKFISH_CONFIG.hashMiB,
      skillLevel: STOCKFISH_CONFIG.skillLevel,
      uciLimitStrength: STOCKFISH_CONFIG.uciLimitStrength,
      multiPv: STOCKFISH_CONFIG.multiPv,
      moveTimeMs: STOCKFISH_CONFIG.moveTimeMs,
    },
  };
}

function buildStockfishEngine(plan, onSearchEvent) {
  const { config } = plan;
  return new UciEngine({
    id: 'stockfish',
    command: STOCKFISH_BINARY,
    args: [],
    cwd: path.dirname(STOCKFISH_BINARY),
    initOptions: [
      `setoption name UCI_LimitStrength value ${config.uciLimitStrength}`,
      `setoption name Skill Level value ${config.skillLevel}`,
      'setoption name MultiPV value 1',
      'setoption name Ponder value false',
      `setoption name Threads value ${config.threads}`,
      `setoption name Hash value ${config.hashMiB}`,
    ],
    readyTimeoutMs: 60_000,
    hardStopMs: HARD_STOP_MS,
    stopKillMs: STOP_KILL_MS,
    onLine: process.env.LV999_DEBUG === '1' ? (line) => process.stderr.write(`[stockfish] ${line}\n`) : undefined,
    onSearchEvent,
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** `options.detectHardware` is an optional test seam; production reads real machine resources. */
export async function createEngineRuntime(options = {}) {
  const hardware = detectHardware(options.detectHardware);
  const notes = [];
  let unavailableNotice = 'Lv999 原生引擎当前不可用，请改用 Lv1–Lv8。';
  let engine = null;
  let selected = null;
  let plan = null;
  const runId = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const config = STOCKFISH_CONFIG;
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
      threads: config.threads,
      hashMiB: config.hashMiB,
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
      `[lv999][timing] #${sample.seq} ${outcome} ${flag} engine=${sample.engine ?? '-'} move=${sample.move ?? '-'} elapsed=${elapsedMs}ms budget=${MOVE_TIME_MS}ms depth=${sample.depth ?? '-'} nodes=${sample.nodes ?? '-'} threads=${sample.threads} hash=${sample.hashMiB}MiB`,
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

  if (!hardware.qualified) {
    unavailableNotice = '当前设备未达到 Lv999 的 CPU 或内存要求，请改用 Lv1–Lv8。';
    notes.push('硬件未达到原生完整版 Stockfish 19 的 20 线程与内存门槛，未启动引擎。');
  } else if (!existsSync(STOCKFISH_BINARY)) {
    notes.push(`缺少 Lv999 所需的原生 Stockfish 19 引擎文件：${path.relative(ROOT, STOCKFISH_BINARY)}。`);
  } else {
    const stockfishPlan = planStockfish();
    const candidate = buildStockfishEngine(stockfishPlan, onSearchEvent);
    try {
      await candidate.start();
      if (!/Stockfish/i.test(candidate.detectedName) || !/\b19\b/.test(candidate.detectedName)) {
        throw new Error(`此文件不是 Stockfish 19 完整版（报告为 ${candidate.detectedName || '未知引擎'}）。`);
      }
      await candidate.search(START_FEN, {
        jobId: 'warmup',
        movetimeMs: STOCKFISH_WARMUP_MS,
        hardStopMs: STOCKFISH_WARMUP_HARD_STOP_MS,
        multiPv: 1,
      });
      engine = candidate;
      selected = stockfishPlan.id;
      plan = stockfishPlan;
    } catch (error) {
      notes.push(`原生 Stockfish 19 未能启动或预热（${errorMessage(error)}），Lv999 保持不可用。`);
      await candidate.shutdown();
    }
  }

  const decision = selected === 'stockfish'
    ? 'Lv999 使用原生完整版 Stockfish 19（20 线程、4096 MiB 哈希、Skill 20、每步目标 4.95 秒）。'
    : hardware.qualified
      ? '硬件达到 Lv999 要求，但原生引擎未就绪；未回退到其他引擎。'
      : '当前设备未达到 Lv999 硬件要求，未启动引擎或回退到其他引擎。';
  const reason = [hardware.reason, decision, ...notes].filter(Boolean).join(' ');

  let stopping = false;

  async function status() {
    const nodeMemoryMiB = Math.round(process.memoryUsage().rss / MIB);
    const ready = Boolean(engine?.ready) && !stopping;
    return {
      level: 999,
      ready,
      available: ready,
      engine: selected,
      engineLabel: plan?.engineLabel ?? STOCKFISH_CONFIG.label,
      backendLabel: plan?.backendLabel ?? '',
      selectedBy: 'auto',
      reason,
      notice:
        ready
          ? null
          : stopping
            ? 'Lv999 服务正在停止。'
            : unavailableNotice,
      hardware,
      requirements: HARDWARE_REQUIREMENT,
      timing: {
        targetMoveMs: MOVE_TIME_MS,
        hardStopMs: HARD_STOP_MS,
        killAfterMs: HARD_STOP_MS + STOP_KILL_MS,
        maxMoveMs: MAX_MOVE_MS,
        monitoring: true,
        logFile: TIMING_LOG_FILE,
        stats: timingStats(),
        recent: monitor.recent.slice(-20),
      },
      stockfish:
        selected === 'stockfish' && plan
          ? {
              available: true,
              selected: true,
              binaryFile: path.basename(STOCKFISH_BINARY),
              ...plan.config,
            }
          : {
              available: false,
              selected: false,
              binaryFile: path.basename(STOCKFISH_BINARY),
              binaryPresent: existsSync(STOCKFISH_BINARY),
              threads: STOCKFISH_CONFIG.threads,
              hashMiB: STOCKFISH_CONFIG.hashMiB,
              skillLevel: STOCKFISH_CONFIG.skillLevel,
              uciLimitStrength: STOCKFISH_CONFIG.uciLimitStrength,
              moveTimeMs: STOCKFISH_CONFIG.moveTimeMs,
              reason: notes.at(-1),
            },
      diagnostics: {
        nodeMemoryMiB,
        detectedEngineName: engine?.detectedName || undefined,
        error: engine ? undefined : notes.at(-1),
        source: '自动检测',
      },
      summary: ready && plan
        ? `Lv999：${plan.engineLabel} · ${plan.config.threads} 线程 · ${plan.config.hashMiB} MiB 哈希 · 每步 ${(MOVE_TIME_MS / 1000).toFixed(2)} 秒`
        : hardware.qualified
          ? 'Lv999：原生完整版 Stockfish 19 当前不可用'
          : 'Lv999：当前设备未达到 CPU 或内存要求',
    };
  }

  appendRecord({
    type: 'session',
    runId,
    at: new Date().toISOString(),
    engine: selected,
    engineLabel: plan?.engineLabel ?? null,
    threads: config.threads,
    hashMiB: config.hashMiB,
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
      if (stopping || !engine) {
        throw new EngineUnavailableError(
          'Lv999 当前不可用：需要原生完整版 Stockfish 19、至少 20 个可用逻辑处理器、16 GiB 总内存及启动时至少 6 GiB 可用内存。',
        );
      }
      return engine.search(fen, {
        jobId,
        movetimeMs: MOVE_TIME_MS,
        hardStopMs: HARD_STOP_MS,
        // Lv999 is fixed at full-strength single-PV search; never let a client
        // turn the page's multi-candidate fog helper into MultiPV 8 here.
        multiPv: STOCKFISH_CONFIG.multiPv,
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

export { EngineCancelledError };
