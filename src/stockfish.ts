/**
 * Local Stockfish 19 (WASM, single-threaded, small NNUE) running in a Web Worker.
 *
 * Levels 1–8 follow Lichess fishnet's current SkillLevel mapping:
 * https://github.com/lichess-org/fishnet/blob/main/src/api.rs
 *
 * Stockfish 19 accepts Skill Level values from 0 to 20. Lichess asks for
 * negative skill values on levels 1–3, which official Stockfish rejects, so the
 * local build uses the closest supported value (0) and keeps Lichess' time and
 * depth limits unchanged.
 *
 * Levels 1–8 are deliberately lightweight and stay in this in-page WASM worker.
 * Lv999 uses the full multithreaded Stockfish.js build through WebLv999Engine,
 * or the optional native Stockfish 19 backend when it is deployed; it is not
 * sent through this lightweight worker.
 */
import { CandidateCollector, type EngineCandidate } from './ai-move';

export type AiLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 999;
export type BrowserAiLevel = Exclude<AiLevel, 999>;

export interface AiLevelSpec {
  /** Requested Skill Level; the UCI value is clamped to the engine's 0–20 range. */
  readonly requestedSkill: number;
  readonly uciSkill: number;
  readonly depth: number;
  readonly moveTimeMs: number;
}

export interface StockfishMoveResult {
  readonly move: string;
  /** Wall-clock time from requesting this turn until the worker's bestmove. */
  readonly elapsedMs: number;
  /** Root moves from the final MultiPV information, ordered by multipv index. */
  readonly candidates: readonly EngineCandidate[];
}

function level(requestedSkill: number, depth: number, moveTimeMs: number): AiLevelSpec {
  return {
    requestedSkill,
    uciSkill: Math.max(0, requestedSkill),
    depth,
    moveTimeMs,
  };
}

/** The lightweight browser worker only serves Levels 1–8. */
export const AI_LEVELS: Readonly<Record<BrowserAiLevel, AiLevelSpec>> = {
  1: level(-9, 5, 50),
  2: level(-5, 5, 100),
  3: level(-1, 5, 150),
  4: level(3, 5, 200),
  5: level(7, 5, 300),
  6: level(11, 8, 400),
  7: level(16, 13, 500),
  8: level(20, 22, 1000),
};

export function isAiLevel(value: number): value is AiLevel {
  return Number.isInteger(value) && (value === 999 || (value >= 1 && value <= 8));
}

const ENGINE_SCRIPT_URL = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`;
const READY_TIMEOUT_MS = 20_000;
const STOP_GRACE_MS = 5_000;
const STOP_HARD_TIMEOUT_MS = 2_000;

interface SearchJob {
  readonly resolve: (result: StockfishMoveResult | null) => void;
  readonly reject: (error: Error) => void;
  readonly finished: Promise<void>;
  readonly markFinished: () => void;
  readonly startedAt: number;
  readonly collector: CandidateCollector;
  cancelled: boolean;
  timer: number;
  hardStopTimer?: number;
}

/**
 * One worker, one active search. Cancelled searches are stopped with UCI
 * `stop`; a following search waits for the previous `bestmove` before it
 * starts. This prevents a late reply from an abandoned turn racing a new one.
 */
export class StockfishEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private initTimer: number | undefined;
  private active: SearchJob | null = null;

  async findBestMove(fen: string, levelNumber: BrowserAiLevel, multiPv = 1): Promise<StockfishMoveResult | null> {
    const startedAt = performance.now();
    const candidateCount = Number.isInteger(multiPv) ? Math.max(1, Math.min(8, multiPv)) : 1;
    // At most one caller can own the engine. If another search is still
    // unwinding (for example after a cancel), wait for its bestmove first.
    for (;;) {
      while (this.active) await this.active.finished;
      await this.ensureReady();
      if (!this.active) break;
    }

    const spec = AI_LEVELS[levelNumber];
    return new Promise<StockfishMoveResult | null>((resolve, reject) => {
      const worker = this.worker;
      if (!worker) {
        reject(new Error('Stockfish worker is not available.'));
        return;
      }

      let markFinished = () => {};
      const finished = new Promise<void>((finish) => {
        markFinished = finish;
      });

      const job: SearchJob = {
        resolve,
        reject,
        finished,
        markFinished,
        startedAt,
        collector: new CandidateCollector(candidateCount),
        cancelled: false,
        timer: window.setTimeout(() => {
          if (this.active !== job) return;
          job.cancelled = true;
          this.send('stop');
          job.hardStopTimer = window.setTimeout(() => {
            if (this.active === job) {
              this.fail(new Error('Stockfish search timed out.'));
            }
          }, STOP_HARD_TIMEOUT_MS);
        }, spec.moveTimeMs + STOP_GRACE_MS),
      };

      this.active = job;
      this.send(`setoption name Skill Level value ${spec.uciSkill}`);
      this.send(`setoption name MultiPV value ${candidateCount}`);
      this.send(`position fen ${fen}`);
      this.send(`go movetime ${spec.moveTimeMs} depth ${spec.depth}`);
    });
  }

  /** Ask the current search to stop. Its promise resolves with null. */
  cancel(): void {
    const job = this.active;
    if (!job || job.cancelled) return;
    job.cancelled = true;
    this.send('stop');
  }

  private async ensureReady(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) return this.initPromise;

    let resolveInit: (() => void) | null = null;
    let rejectInit: ((error: Error) => void) | null = null;
    const initPromise = new Promise<void>((resolve, reject) => {
      resolveInit = resolve;
      rejectInit = reject;
    });
    this.initPromise = initPromise;
    this.initResolve = resolveInit;
    this.initReject = rejectInit;

    try {
      const worker = new Worker(ENGINE_SCRIPT_URL);
      this.worker = worker;

      worker.onmessage = (event: MessageEvent) => {
        if (this.worker !== worker) return;
        const data: unknown = event.data;
        this.handleLine(typeof data === 'string' ? data : String(data));
      };
      worker.onerror = (event: ErrorEvent) => {
        if (this.worker !== worker) return;
        event.preventDefault();
        this.fail(new Error(event.message || 'Stockfish worker failed to load.'));
      };
      worker.onmessageerror = () => {
        if (this.worker !== worker) return;
        this.fail(new Error('Stockfish worker sent an unreadable message.'));
      };

      this.initTimer = window.setTimeout(() => {
        if (this.worker === worker && !this.ready) {
          this.fail(new Error('Stockfish worker did not become ready in time.'));
        }
      }, READY_TIMEOUT_MS);

      worker.postMessage('uci');
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error('Stockfish worker failed to load.'));
    }

    return initPromise;
  }

  private send(command: string): void {
    this.worker?.postMessage(command);
  }

  private handleLine(line: string): void {
    if (line === 'uciok') {
      if (this.ready) return;
      window.clearTimeout(this.initTimer);
      this.initTimer = undefined;
      this.ready = true;
      // Explicitly keep full strength enabled and use a single principal variation.
      // Skill Level is selected before every search from the active AI tier.
      this.send('setoption name UCI_LimitStrength value false');
      this.send('setoption name MultiPV value 1');
      const resolve = this.initResolve;
      this.initResolve = null;
      this.initReject = null;
      resolve?.();
      return;
    }

    if (this.active && line.startsWith('info ')) {
      this.active.collector.accept(line);
      return;
    }

    if (!line.startsWith('bestmove')) return;
    const job = this.active;
    if (!job) return;
    this.active = null;
    window.clearTimeout(job.timer);
    if (job.hardStopTimer !== undefined) window.clearTimeout(job.hardStopTimer);

    const token = line.split(/\s+/)[1] ?? '';
    if (job.cancelled || token === '' || token === '(none)' || token === '0000') {
      job.resolve(null);
    } else {
      job.resolve({
        move: token,
        // Keep sub-millisecond precision so a duration just below one second
        // cannot round up to 1.00 s in the UI.
        elapsedMs: Math.max(0, performance.now() - job.startedAt),
        candidates: job.collector.candidates(),
      });
    }
    job.markFinished();
  }

  private fail(error: Error): void {
    const worker = this.worker;
    this.worker = null;
    this.ready = false;
    this.initPromise = null;

    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
    if (this.initTimer !== undefined) {
      window.clearTimeout(this.initTimer);
      this.initTimer = undefined;
    }

    const rejectInit = this.initReject;
    this.initResolve = null;
    this.initReject = null;
    rejectInit?.(error);

    const job = this.active;
    this.active = null;
    if (job) {
      window.clearTimeout(job.timer);
      if (job.hardStopTimer !== undefined) window.clearTimeout(job.hardStopTimer);
      job.reject(error);
      job.markFinished();
    }
  }
}
