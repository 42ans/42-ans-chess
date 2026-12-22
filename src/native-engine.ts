/**
 * Browser client for the local Lv999 native backend.
 *
 * Levels 1–8 never use this client. Lv999 is the native full Stockfish 19
 * process on the player's CPU. A request carries one FEN and a unique job id;
 * cancelling aborts the fetch and tells the backend to stop only that job, so
 * an old turn can never stop a newly started search.
 */
import type { EngineCandidate } from './ai-move';

export interface NativeHardwareInfo {
  platform: string;
  arch: string;
  logicalProcessors: number;
  totalMemoryMiB: number;
  availableMemoryMiB: number;
  cpuQualified: boolean;
  totalMemoryQualified: boolean;
  availableMemoryQualified: boolean;
  qualified: boolean;
  reason: string;
}

export interface NativeHardwareRequirement {
  minLogicalProcessors: number;
  minTotalMemoryMiB: number;
  minAvailableMemoryMiB: number;
  threads: number;
  hashMiB: number;
}

export interface NativeTimingSample {
  seq: number;
  at: string;
  engine: 'stockfish' | null;
  threads: number | null;
  hashMiB: number | null;
  outcome: 'ok' | 'cancelled' | 'empty' | 'error';
  elapsedMs: number;
  budgetMs: number;
  overBudget: boolean;
  watchdogTriggered: boolean;
  stopReason: string;
  move: string | null;
  depth: number | null;
  nodes: number | null;
  nps: number | null;
}

export interface NativeTimingStats {
  count: number;
  averageMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  overBudgetCount: number;
  watchdogStopCount: number;
  cancelledCount: number;
  errorCount: number;
  last: NativeTimingSample | null;
}

export interface NativeEngineStatus {
  level: 999;
  ready: boolean;
  available: boolean;
  engine: 'stockfish' | null;
  engineLabel: string;
  backendLabel: string;
  selectedBy: 'auto' | 'override';
  reason: string;
  /**
   * Optional user-facing notice for an unavailable deployment. It distinguishes
   * a missing native backend from a probed device that misses the CPU/RAM gate.
   */
  notice?: string | null;
  /** Static online deployment that can fall back to the full browser engine. */
  webFallback?: boolean;
  hardware: NativeHardwareInfo;
  requirements: NativeHardwareRequirement;
  timing: {
    targetMoveMs: number;
    hardStopMs: number;
    maxMoveMs: number;
    monitoring?: boolean;
    logFile?: string;
    stats?: NativeTimingStats;
    recent?: NativeTimingSample[];
  };
  stockfish?: {
    available: boolean;
    selected: boolean;
    binaryFile?: string;
    binaryPresent?: boolean;
    threads?: number;
    hashMiB?: number;
    skillLevel?: number;
    uciLimitStrength?: boolean;
    moveTimeMs?: number;
    reason?: string;
  };
  diagnostics?: {
    error?: string;
    detectedEngineName?: string;
  };
  summary: string;
}

export interface NativeMoveResult {
  move: string;
  elapsedMs: number;
  depth: number | null;
  nodes: number | null;
  nps: number | null;
  candidates: readonly EngineCandidate[];
}

interface MoveResponse {
  move?: unknown;
  elapsedMs?: unknown;
  depth?: unknown;
  nodes?: unknown;
  nps?: unknown;
  candidates?: unknown;
}

interface ActiveSearch {
  controller: AbortController;
  jobId: string;
  timer: number;
  cancelled: boolean;
  timedOut: boolean;
}

const CLIENT_TIMEOUT_MS = 11_500;
const API_BASE = `${import.meta.env.BASE_URL}api/engine`;

function newJobId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `lv999-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function parseCandidates(raw: unknown): EngineCandidate[] {
  if (!Array.isArray(raw)) return [];
  const candidates: EngineCandidate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { move?: unknown; score?: unknown };
    if (typeof entry.move !== 'string' || !entry.move || !entry.score || typeof entry.score !== 'object') continue;
    const score = entry.score as { type?: unknown; value?: unknown };
    if ((score.type !== 'cp' && score.type !== 'mate') || typeof score.value !== 'number' || !Number.isFinite(score.value)) continue;
    candidates.push({ move: entry.move, score: { type: score.type, value: score.value } });
  }
  return candidates;
}

export class NativeChessEngine {
  private active: ActiveSearch | null = null;

  async getStatus(): Promise<NativeEngineStatus> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`${API_BASE}/status`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`Lv999 status HTTP ${response.status}`);
      const payload = (await response.json()) as Partial<NativeEngineStatus>;
      if (typeof payload.available !== 'boolean' || typeof payload.summary !== 'string' || !payload.timing) {
        throw new Error('Lv999 status response is incomplete.');
      }
      return payload as NativeEngineStatus;
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** Resolve to null when this search was intentionally cancelled. */
  async findBestMove(fen: string, level: 999, _multiPv = 1): Promise<NativeMoveResult | null> {
    if (this.active) this.cancel();
    const controller = new AbortController();
    const jobId = newJobId();
    const job: ActiveSearch = { controller, jobId, timer: 0, cancelled: false, timedOut: false };
    job.timer = window.setTimeout(() => {
      job.timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);
    this.active = job;
    try {
      const response = await fetch(`${API_BASE}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Lv999 is the fixed full-strength Stockfish configuration: MultiPV 1.
        body: JSON.stringify({ fen, level, jobId, multiPv: 1 }),
        cache: 'no-store',
        signal: controller.signal,
      });
      let payload: MoveResponse | { error?: unknown } = {};
      try {
        payload = (await response.json()) as MoveResponse | { error?: unknown };
      } catch {
        // Reported as an HTTP/protocol failure below.
      }
      if (!response.ok) {
        const message = typeof (payload as { error?: unknown }).error === 'string' ? (payload as { error: string }).error : `HTTP ${response.status}`;
        throw new Error(`Lv999 backend: ${message}`);
      }
      if (typeof (payload as MoveResponse).move !== 'string' || !(payload as MoveResponse).move) {
        throw new Error('Lv999 backend returned no move.');
      }
      const numeric = (value: unknown): number | null =>
        typeof value === 'number' && Number.isFinite(value) ? value : null;
      const movePayload = payload as MoveResponse;
      return {
        move: movePayload.move as string,
        elapsedMs: numeric(movePayload.elapsedMs) ?? 0,
        depth: numeric(movePayload.depth),
        nodes: numeric(movePayload.nodes),
        nps: numeric(movePayload.nps),
        candidates: parseCandidates(movePayload.candidates),
      };
    } catch (error) {
      if (job.cancelled) return null;
      if (job.timedOut) throw new Error('Lv999 backend exceeded the client deadline.');
      throw error;
    } finally {
      window.clearTimeout(job.timer);
      if (this.active === job) this.active = null;
    }
  }

  /** Ask the backend to stop the active native search; safe when idle. */
  cancel(): void {
    const job = this.active;
    if (!job) return;
    job.cancelled = true;
    this.active = null;
    window.clearTimeout(job.timer);
    job.controller.abort();
    void fetch(`${API_BASE}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: job.jobId }),
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {
      // The aborted /move request also tells the backend to cancel this job.
    });
  }
}
