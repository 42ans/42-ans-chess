/**
 * Minimal, serialized UCI process client used only by the local Lv999 backend.
 *
 * One engine process handles one search at a time. Cancelled and timed-out
 * searches still wait for their final `bestmove` (or a forced process restart)
 * before the next queued position starts, so a late reply can never win a
 * later turn. For Lv999 this owns the native full Stockfish 19 process;
 * levels 1–8 remain browser-only in src/stockfish.ts.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export class EngineCancelledError extends Error {
  constructor() {
    super('Engine search cancelled');
    this.name = 'EngineCancelledError';
  }
}

export class EngineUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EngineUnavailableError';
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Parse a UCI `info` line's root move, score and optional MultiPV index.
 * Scores are from the side to move's perspective and may be negative.
 * Provisional bound lines are ignored. Lv999 exposes these candidates to the
 * browser, which applies the same repetition-avoidance policy as Lv1–8.
 */
function parseCandidateInfo(line) {
  if (!line.startsWith('info ') || line.startsWith('info string')) return null;
  const score = /(?:^|\s)score (cp|mate) (-?\d+)(?=\s|$)/.exec(line);
  const pv = /(?:^|\s)pv ([^\s]+)(?=\s|$)/.exec(line);
  if (!score || !pv) return null;
  const multipv = /(?:^|\s)multipv (\d+)(?=\s|$)/.exec(line);
  const index = multipv ? Number(multipv[1]) : 1;
  if (!Number.isInteger(index) || index < 1) return null;
  const depth = /(?:^|\s)depth (\d+)(?=\s|$)/.exec(line);
  const nodes = /(?:^|\s)nodes (\d+)(?=\s|$)/.exec(line);
  return {
    index,
    candidate: { move: pv[1], score: { type: score[1], value: Number(score[2]) } },
    generation: depth && nodes ? `d${depth[1]}:n${nodes[1]}` : null,
    provisional: /(?:^|\s)(?:lowerbound|upperbound)(?=\s|$)/.test(line),
  };
}

/**
 * Publish only complete, unique MultiPV batches with settled scores. At a
 * fixed-time stop an engine can be halfway through a new iteration; keeping
 * the previous complete batch avoids mixing iterations or duplicate moves.
 */
class CandidateCollector {
  constructor(requested) {
    this.requested = requested;
    this.pending = new Map();
    this.latest = new Map();
    this.complete = [];
  }

  accept(line) {
    const record = parseCandidateInfo(line);
    if (!record || record.index > this.requested) return;
    this.latest.set(record.index, record.candidate);
    if (record.provisional || record.generation === null) return;
    let batch = this.pending.get(record.generation);
    if (!batch) {
      batch = new Map();
      this.pending.set(record.generation, batch);
    }
    batch.set(record.index, record.candidate);
    if (batch.size !== this.requested) return;
    const snapshot = [...batch.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, candidate]) => candidate);
    if (new Set(snapshot.map((candidate) => candidate.move)).size !== this.requested) return;
    this.complete = snapshot;
    this.pending.clear();
  }

  candidates() {
    if (this.complete.length) return this.complete;
    const seen = new Set();
    const unique = [];
    for (const [, candidate] of [...this.latest.entries()].sort(([left], [right]) => left - right)) {
      if (seen.has(candidate.move)) continue;
      seen.add(candidate.move);
      unique.push(candidate);
    }
    return unique;
  }
}

export class UciEngine {
  /**
   * @param {object} config
   * @param {string} config.id
   * @param {string} config.command
   * @param {string[]} [config.args]
   * @param {string} [config.cwd]
   * @param {string[]} [config.initOptions] UCI `setoption` commands after `uciok`.
   * @param {number} [config.handshakeTimeoutMs]
   * @param {number} [config.readyTimeoutMs]
   * @param {number} [config.hardStopMs] When to send `stop` if no bestmove arrived.
   * @param {number} [config.stopKillMs] When to kill the process after `stop`.
   * @param {(line: string) => void} [config.onLine] Diagnostic hook; never required.
   * @param {(event: object) => void} [config.onSearchEvent] Start/finish telemetry hook.
   */
  constructor(config) {
    this.config = config;
    this.id = config.id;
    this.child = null;
    this.pid = null;
    this.alive = false;
    this.ready = false;
    this.closed = false;
    this.starting = null;
    this.pumping = false;
    this.queue = [];
    this.active = null;
    this.waiters = [];
    this.stdoutBuffer = '';
    this.stderrTail = [];
    this.handshakeTimeoutMs = config.handshakeTimeoutMs ?? 30_000;
    this.readyTimeoutMs = config.readyTimeoutMs ?? 180_000;
    this.hardStopMs = config.hardStopMs ?? 5_500;
    this.stopKillMs = config.stopKillMs ?? 500;
    this.detectedName = '';
    this.detectedAuthor = '';
    this.lastError = '';
    this.lastStableRssMiB = null;
  }

  async ensureStarted() {
    if (this.closed) throw new EngineUnavailableError('Engine backend is shutting down.');
    if (this.alive && this.ready) return;
    if (!this.starting) {
      this.starting = this.start().finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  async start() {
    if (this.closed) throw new EngineUnavailableError('Engine backend is shutting down.');
    this.stdoutBuffer = '';
    this.stderrTail = [];
    const child = spawn(this.config.command, this.config.args ?? [], {
      cwd: this.config.cwd,
      env: { ...process.env, ...(this.config.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.pid = child.pid ?? null;
    this.alive = true;
    this.ready = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this.handleData(chunk));
    child.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        const trimmed = line.trimEnd();
        if (!trimmed) continue;
        this.stderrTail.push(trimmed);
        if (this.stderrTail.length > 24) this.stderrTail.shift();
      }
    });
    child.stdin.on('error', () => {
      // The exit handler reports the useful error; an EPIPE here is only a symptom.
    });
    child.once('error', (error) => this.handleExit(child, error));
    child.once('exit', (code, signal) => this.handleExit(child, null, code, signal));

    try {
      const uciok = this.waitFor((line) => line === 'uciok', this.handshakeTimeoutMs, 'UCI handshake');
      this.write('uci');
      await uciok;
      for (const option of this.config.initOptions ?? []) {
        const command = typeof option === 'function' ? option(this) : option;
        if (command) this.write(command);
      }
      const readyok = this.waitFor((line) => line === 'readyok', this.readyTimeoutMs, 'engine readiness');
      this.write('isready');
      await readyok;
      if (this.child !== child || !this.alive) throw new Error('Engine exited while starting.');
      this.ready = true;
    } catch (error) {
      const detail = this.stderrTail.slice(-5).join(' | ');
      this.lastError = error instanceof Error ? error.message : String(error);
      if (this.child === child) this.forceKill(child);
      throw new EngineUnavailableError(`${this.id}: ${this.lastError}${detail ? ` — ${detail}` : ''}`);
    }
  }

  /**
   * Queue a fixed-time search.
   * @param {string} fen
   * @param {{jobId?: string, movetimeMs?: number, hardStopMs?: number, multiPv?: number}} [options]
   * @returns {Promise<{move: string, elapsedMs: number, jobId: string, info: string, depth: number|null, nodes: number|null, nps: number|null, candidates: Array<{move: string, score: {type: 'cp'|'mate', value: number}}>}>}
   */
  search(fen, options = {}) {
    return new Promise((resolve, reject) => {
      const requestedMultiPv = Number.isInteger(options.multiPv) ? options.multiPv : 1;
      const job = {
        id: options.jobId ?? randomUUID(),
        fen,
        movetimeMs: Math.max(1, Math.round(options.movetimeMs ?? 4_950)),
        hardStopMs: options.hardStopMs ?? this.hardStopMs,
        multiPv: Math.max(1, Math.min(8, requestedMultiPv)),
        collector: new CandidateCollector(Math.max(1, Math.min(8, requestedMultiPv))),
        resolve,
        reject,
        state: 'queued',
        cancelled: false,
        stopSent: false,
        stopReason: '',
        lastInfo: '',
        hardTimer: null,
        killTimer: null,
        startedAt: 0,
        startedAtWall: '',
      };
      this.queue.push(job);
      void this.pump();
    });
  }

  cancel(jobId) {
    if (jobId) {
      const index = this.queue.findIndex((job) => job.id === jobId);
      if (index >= 0) {
        const [job] = this.queue.splice(index, 1);
        job.cancelled = true;
        job.reject(new EngineCancelledError());
      }
      if (this.active?.id === jobId) {
        this.active.cancelled = true;
        this.requestStop(this.active, 'cancelled');
      }
      return;
    }
    for (const job of this.queue.splice(0)) {
      job.cancelled = true;
      job.reject(new EngineCancelledError());
    }
    if (this.active) {
      this.active.cancelled = true;
      this.requestStop(this.active, 'cancelled');
    }
  }

  async pump() {
    if (this.pumping || this.closed) return;
    this.pumping = true;
    try {
      while (!this.active && this.queue.length) {
        const job = this.queue.shift();
        if (job.cancelled) {
          job.reject(new EngineCancelledError());
          continue;
        }
        try {
          await this.ensureStarted();
        } catch (error) {
          job.reject(error);
          // A missing/broken binary will not become available for the next queued job.
          for (const queued of this.queue.splice(0)) queued.reject(error);
          return;
        }
        if (job.cancelled) {
          job.reject(new EngineCancelledError());
          continue;
        }
        if (this.active || this.closed) {
          // Put the job back at the front if another pump claimed the engine.
          this.queue.unshift(job);
          return;
        }
        this.begin(job);
      }
    } finally {
      this.pumping = false;
      if (!this.active && this.queue.length && !this.closed) queueMicrotask(() => void this.pump());
    }
  }

  begin(job) {
    this.active = job;
    job.state = 'active';
    job.startedAt = performance.now();
    job.startedAtWall = new Date().toISOString();
    this.emitSearchEvent({
      type: 'start',
      jobId: job.id,
      fen: job.fen,
      movetimeMs: job.movetimeMs,
      startedAtWall: job.startedAtWall,
    });
    job.hardTimer = setTimeout(() => {
      if (this.active === job) this.requestStop(job, 'hard-timeout');
    }, job.hardStopMs);
    // MultiPV is chosen for each search. The engine is idle here: a cancelled
    // or timed-out search still owns `active` until its final bestmove arrives.
    this.write(`setoption name MultiPV value ${job.multiPv}`);
    this.write(`position fen ${job.fen}`);
    this.write(`go movetime ${job.movetimeMs}`);
  }

  requestStop(job, reason) {
    if (!job || job.stopSent) return;
    job.stopSent = true;
    job.stopReason = reason;
    this.write('stop');
    job.killTimer = setTimeout(() => {
      if (this.active !== job) return;
      this.lastError = `Search ${job.id} did not stop within ${this.stopKillMs} ms (${reason}).`;
      if (this.child) this.forceKill(this.child);
    }, this.stopKillMs);
  }

  write(line) {
    const stdin = this.child?.stdin;
    if (!stdin || !stdin.writable) throw new Error(`${this.id}: engine stdin is not writable.`);
    this.config.onLine?.(`> ${line}`);
    stdin.write(`${line}\n`);
  }

  handleData(chunk) {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line) this.handleLine(line);
    }
  }

  handleLine(line) {
    this.config.onLine?.(line);
    if (line.startsWith('id name ')) this.detectedName = line.slice(8).trim();
    else if (line.startsWith('id author ')) this.detectedAuthor = line.slice(10).trim();

    if (this.active && line.startsWith('info ') && !line.startsWith('info string')) {
      if (line.includes(' nodes ')) this.active.lastInfo = line;
      this.active.collector.accept(line);
    }

    for (const waiter of [...this.waiters]) {
      if (!waiter.predicate(line)) continue;
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    }

    if (line.startsWith('bestmove ')) {
      const job = this.active;
      if (!job) return;
      const token = line.split(/\s+/)[1] ?? '';
      this.finishActive(job, token);
    }
  }

  finishActive(job, token) {
    if (this.active !== job) return;
    clearTimeout(job.hardTimer);
    if (job.killTimer) clearTimeout(job.killTimer);
    this.active = null;
    const elapsedMs = Math.round(performance.now() - job.startedAt);
    const info = job.lastInfo;
    const numberAfter = (pattern) => {
      const match = info.match(pattern);
      return match ? Number(match[1]) : null;
    };
    const depth = numberAfter(/ depth (\d+)/);
    const nodes = numberAfter(/ nodes (\d+)/);
    const nps = numberAfter(/ nps (\d+)/);
    const candidates = job.collector.candidates();
    const empty = !token || token === '(none)' || token === '0000';
    const outcome = job.cancelled ? 'cancelled' : empty ? 'empty' : 'ok';
    this.emitSearchEvent({
      type: 'finish',
      jobId: job.id,
      elapsedMs,
      outcome,
      move: empty ? null : token,
      depth,
      nodes,
      nps,
      stopReason: job.stopReason || 'bestmove',
      error: outcome === 'empty' ? `${this.id}: engine returned no move.` : undefined,
      finishedAt: new Date().toISOString(),
    });
    if (job.cancelled) {
      job.reject(new EngineCancelledError());
    } else if (empty) {
      job.reject(new Error(`${this.id}: engine returned no move.`));
    } else {
      job.resolve({
        move: token,
        elapsedMs,
        jobId: job.id,
        info,
        depth,
        nodes,
        nps,
        candidates,
      });
    }
    if (!this.closed) queueMicrotask(() => void this.pump());
  }

  handleExit(child, error, code = null, signal = null) {
    if (this.child !== child) return;
    this.child = null;
    this.pid = null;
    this.alive = false;
    this.ready = false;
    const detail = this.stderrTail.slice(-4).join(' | ');
    const message = error?.message ?? `${this.id} exited (code ${code ?? 'null'}, signal ${signal ?? 'null'})${detail ? ` — ${detail}` : ''}`;

    const exitError = new EngineUnavailableError(message);
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(exitError);
    }
    const job = this.active;
    if (job) {
      clearTimeout(job.hardTimer);
      if (job.killTimer) clearTimeout(job.killTimer);
      this.emitSearchEvent({
        type: 'finish',
        jobId: job.id,
        elapsedMs: Math.round(performance.now() - job.startedAt),
        outcome: job.cancelled ? 'cancelled' : 'error',
        move: null,
        depth: null,
        nodes: null,
        nps: null,
        stopReason: job.stopReason || 'process-exit',
        error: message,
        finishedAt: new Date().toISOString(),
      });
      this.active = null;
      job.reject(job.cancelled ? new EngineCancelledError() : exitError);
    }
    if (!this.closed && this.queue.length) queueMicrotask(() => void this.pump());
  }

  waitFor(predicate, timeoutMs, label) {
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject, label, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`Timed out waiting for ${label} after ${timeoutMs} ms.`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  emitSearchEvent(event) {
    const callback = this.config.onSearchEvent;
    if (typeof callback !== 'function') return;
    try {
      callback({ ...event, engine: this.id });
    } catch {
      // Monitoring must never interfere with a search.
    }
  }

  forceKill(child = this.child) {
    if (!child) return;
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }

  async memorySnapshot() {
    if (!this.pid || process.platform !== 'linux') return null;
    try {
      const status = await readFile(`/proc/${this.pid}/status`, 'utf8');
      const rssKiB = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0);
      const hwmKiB = Number(status.match(/^VmHWM:\s+(\d+)/m)?.[1] ?? 0);
      if (rssKiB) this.lastStableRssMiB = Math.round(rssKiB / 1024);
      return {
        rssMiB: Math.round(rssKiB / 1024),
        peakRssMiB: Math.round(hwmKiB / 1024),
      };
    } catch {
      return null;
    }
  }

  async shutdown() {
    this.closed = true;
    for (const job of this.queue.splice(0)) {
      job.cancelled = true;
      job.reject(new EngineCancelledError());
    }
    if (this.active) {
      this.active.cancelled = true;
      this.requestStop(this.active, 'shutdown');
    }
    const child = this.child;
    if (!child) return;
    try {
      if (child.stdin.writable) child.stdin.write('quit\n');
    } catch {
      // Force kill below.
    }
    const exited = new Promise((resolve) => child.once('exit', resolve));
    await Promise.race([exited, delay(700)]);
    if (this.child === child) {
      this.forceKill(child);
      await Promise.race([exited, delay(300)]);
    }
  }
}
