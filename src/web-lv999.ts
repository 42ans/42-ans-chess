/**
 * Lv999 online: the full Stockfish 19 NNUE build compiled to multithreaded
 * WebAssembly by Stockfish.js (https://github.com/nmrugg/stockfish.js).
 *
 * A browser may download and run WebAssembly automatically, but it may not
 * download and execute a native .exe. This worker therefore mirrors the fixed
 * Lv999 UCI strength configuration while running inside the visitor's browser.
 * It is a separate runtime from the optional native backend; the native
 * backend remains preferred whenever it is deployed and ready.
 */
import { CandidateCollector, type EngineCandidate } from './ai-move';
import {
  WEB_LV999_CONFIG,
  WEB_LV999_LOAD_TIMEOUT_MESSAGE,
  checkWebLv999Support,
  parseWebLv999DownloadProgress,
  type WebLv999DownloadProgress,
  type WebLv999Environment,
} from './web-lv999-core';

export {
  WEB_LV999_CONFIG,
  WEB_LV999_HARDWARE_REQUIREMENT,
  WEB_LV999_LOAD_FAILED_MESSAGE,
  WEB_LV999_UNSUPPORTED_MESSAGE,
  checkWebLv999Support,
  parseWebLv999DownloadProgress,
  webLv999FailureMessage,
} from './web-lv999-core';
export type { WebLv999DownloadProgress, WebLv999Environment, WebLv999Support } from './web-lv999-core';

function browserEnvironment(): WebLv999Environment {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    crossOriginIsolated: typeof crossOriginIsolated === 'boolean' && crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    webAssembly: typeof WebAssembly !== 'undefined',
    workers: typeof Worker !== 'undefined',
    logicalProcessors: nav.hardwareConcurrency,
    deviceMemoryGiB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
  };
}

export interface WebLv999MoveResult {
  readonly move: string;
  readonly elapsedMs: number;
  readonly candidates: readonly EngineCandidate[];
}

export interface WebLv999EngineOptions {
  /** Real byte progress emitted by the Stockfish.js loader while downloading WASM. */
  readonly onDownloadProgress?: (progress: WebLv999DownloadProgress) => void;
}

interface SearchJob {
  readonly resolve: (result: WebLv999MoveResult | null) => void;
  readonly reject: (error: Error) => void;
  readonly finished: Promise<void>;
  readonly markFinished: () => void;
  readonly startedAt: number;
  readonly collector: CandidateCollector;
  readonly timer: number;
  cancelled: boolean;
  hardStopTimer?: number;
}

const READY_TIMEOUT_MS = 120_000;
const STOP_GRACE_MS = 2_500;
const STOP_HARD_TIMEOUT_MS = 3_000;

/**
 * One Stockfish.js worker, one active search. The worker is created lazily so
 * visitors who do not choose Lv999 never download the full neural network.
 */
export class WebLv999Engine {
  private worker: Worker | null = null;
  private progressPort: MessagePort | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private initTimer: number | undefined;
  private active: SearchJob | null = null;

  constructor(private readonly options: WebLv999EngineOptions = {}) {}

  /** Download, start, configure, and preallocate the full engine once. */
  async prepare(): Promise<void> {
    await this.ensureReady();
  }

  async findBestMove(fen: string): Promise<WebLv999MoveResult | null> {
    for (;;) {
      while (this.active) await this.active.finished;
      await this.ensureReady();
      if (!this.active) break;
    }

    return new Promise<WebLv999MoveResult | null>((resolve, reject) => {
      const worker = this.worker;
      if (!worker) {
        reject(new Error('Lv999 full browser engine is unavailable; reload and try again.'));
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
        startedAt: performance.now(),
        collector: new CandidateCollector(WEB_LV999_CONFIG.multiPv),
        cancelled: false,
        timer: window.setTimeout(() => {
          if (this.active !== job) return;
          job.cancelled = true;
          this.send('stop');
          job.hardStopTimer = window.setTimeout(() => {
            if (this.active === job) this.fail(new Error('Lv999 full browser engine search timed out.'));
          }, STOP_HARD_TIMEOUT_MS);
        }, WEB_LV999_CONFIG.moveTimeMs + STOP_GRACE_MS),
      };

      this.active = job;
      this.send(`position fen ${fen}`);
      this.send(`go movetime ${WEB_LV999_CONFIG.moveTimeMs}`);
    });
  }

  cancel(): void {
    const job = this.active;
    if (!job || job.cancelled) return;
    job.cancelled = true;
    this.send('stop');
  }

  private async ensureReady(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) return this.initPromise;

    const support = checkWebLv999Support(browserEnvironment());
    if (!support.eligible) return Promise.reject(new Error(support.notice));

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
      const worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19.js`);
      this.worker = worker;
      let phase: 'uci' | 'options' | 'ready' = 'uci';
      let detectedName = '';
      let progressRequested = false;

      worker.onmessage = (event: MessageEvent) => {
        if (this.worker !== worker) return;
        const data: unknown = event.data;
        const line = typeof data === 'string' ? data : String(data);
        // Stockfish.js's worker advertises its dedicated progress channel after
        // this handshake. Progress messages then arrive on the MessagePort,
        // keeping them out of the UCI stdout message stream handled below.
        if (line === 'info WillOutputEngineDownloadProgress') {
          if (progressRequested) return;
          progressRequested = true;
          const channel = new MessageChannel();
          this.progressPort = channel.port1;
          channel.port1.onmessage = (progressEvent: MessageEvent) => {
            if (this.progressPort !== channel.port1) return;
            const progress = parseWebLv999DownloadProgress(progressEvent.data);
            if (!progress) return;
            this.options.onDownloadProgress?.(progress);
            if (progress.percent >= 100) {
              channel.port1.close();
              if (this.progressPort === channel.port1) this.progressPort = null;
            }
          };
          channel.port1.start();
          worker.postMessage({ progressPort: channel.port2 }, [channel.port2]);
          return;
        }
        if (line.startsWith('id name ')) detectedName = line.slice('id name '.length).trim();

        if (phase === 'uci' && line === 'uciok') {
          if (!/^Stockfish\b/i.test(detectedName) || !/\b19\b/.test(detectedName) || /\blite\b/i.test(detectedName)) {
            this.fail(new Error(`unexpected engine ${detectedName || 'unknown'}`));
            return;
          }
          phase = 'options';
          this.send('setoption name UCI_LimitStrength value false');
          this.send(`setoption name Skill Level value ${WEB_LV999_CONFIG.skillLevel}`);
          this.send(`setoption name MultiPV value ${WEB_LV999_CONFIG.multiPv}`);
          this.send(`setoption name Threads value ${WEB_LV999_CONFIG.threads}`);
          this.send(`setoption name Hash value ${WEB_LV999_CONFIG.hashMiB}`);
          this.send('isready');
          return;
        }

        if (phase === 'options' && line === 'readyok') {
          phase = 'ready';
          window.clearTimeout(this.initTimer);
          this.initTimer = undefined;
          this.closeProgressPort();
          this.ready = true;
          this.send('ucinewgame');
          const resolve = this.initResolve;
          this.initResolve = null;
          this.initReject = null;
          resolve?.();
          return;
        }

        if (phase === 'ready') this.handleSearchLine(line);
      };
      worker.onerror = (event: ErrorEvent) => {
        if (this.worker !== worker) return;
        event.preventDefault();
        this.fail(new Error('Stockfish Web Worker error.'));
      };
      worker.onmessageerror = () => {
        if (this.worker !== worker) return;
        this.fail(new Error('Stockfish Web Worker returned an unreadable message.'));
      };

      this.initTimer = window.setTimeout(() => {
        if (this.worker === worker && !this.ready) {
          this.fail(new Error(WEB_LV999_LOAD_TIMEOUT_MESSAGE));
        }
      }, READY_TIMEOUT_MS);

      // Ask the pinned loader to expose its real download progress, then start
      // the normal UCI handshake without waiting for the optional channel.
      worker.postMessage('setoption name CanOutputEngineDownloadProgress');
      this.send('uci');
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error('Stockfish Web Worker failed to start.'));
    }

    return initPromise;
  }

  private send(command: string): void {
    this.worker?.postMessage(command);
  }

  private closeProgressPort(): void {
    this.progressPort?.close();
    this.progressPort = null;
  }

  private handleSearchLine(line: string): void {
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
        elapsedMs: Math.max(0, performance.now() - job.startedAt),
        candidates: job.collector.candidates(),
      });
    }
    job.markFinished();
  }

  private fail(error: Error): void {
    const worker = this.worker;
    this.worker = null;
    this.closeProgressPort();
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
