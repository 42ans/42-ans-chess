/**
 * AI root-move selection shared by the browser Stockfish worker and Lv999.
 *
 * UCI scores are reported from the side to move's perspective. A centipawn
 * score may therefore be negative. "Within 50% of the first choice" is defined
 * against the magnitude of that first score:
 *
 *     |candidate - first| <= |first| / 2
 *
 * Using the absolute value as the denominator is what makes negative scores
 * work: for example, -150 cp is within 50% of -100 cp, while -151 cp is not.
 * When the first score is zero its tolerance is also zero, so only another
 * zero-centipawn move qualifies. Mate scores have no centipawn percentage and
 * are never swapped in by this rule.
 */

export type EngineScoreType = 'cp' | 'mate';

export interface EngineScore {
  readonly type: EngineScoreType;
  readonly value: number;
}

export interface EngineCandidate {
  /** UCI long algebraic notation, e.g. e2e4 or e7e8q. */
  readonly move: string;
  readonly score: EngineScore;
}

export interface ParsedUciCandidate {
  readonly index: number;
  readonly candidate: EngineCandidate;
}

interface ParsedUciRecord extends ParsedUciCandidate {
  readonly generation: string | null;
  readonly provisional: boolean;
}

/** Number of root moves requested when a legal move could cause a repetition draw. */
export const REPETITION_CANDIDATE_COUNT = 5;

function parseUciRecord(line: string): ParsedUciRecord | null {
  if (!line.startsWith('info ') || line.startsWith('info string')) return null;

  const score = /(?:^|\s)score (cp|mate) (-?\d+)(?=\s|$)/.exec(line);
  const pv = /(?:^|\s)pv ([^\s]+)(?=\s|$)/.exec(line);
  if (!score || !pv) return null;

  const multipv = /(?:^|\s)multipv (\d+)(?=\s|$)/.exec(line);
  const index = multipv ? Number(multipv[1]) : 1;
  if (!Number.isInteger(index) || index < 1) return null;

  const depth = /(?:^|\s)depth (\d+)(?=\s|$)/.exec(line);
  const nodes = /(?:^|\s)nodes (\d+)(?=\s|$)/.exec(line);
  const generation = depth && nodes ? `d${depth[1]}:n${nodes[1]}` : null;
  return {
    index,
    candidate: {
      move: pv[1],
      score: {
        type: score[1] as EngineScoreType,
        value: Number(score[2]),
      },
    },
    generation,
    provisional: /(?:^|\s)(?:lowerbound|upperbound)(?=\s|$)/.test(line),
  };
}

/**
 * Read a settled multipv candidate. Provisional bound lines are ignored here;
 * the collector below still uses them only as progress markers.
 */
export function parseUciCandidate(line: string): ParsedUciCandidate | null {
  const record = parseUciRecord(line);
  if (!record || record.provisional) return null;
  return { index: record.index, candidate: record.candidate };
}

/**
 * Engines may be interrupted halfway through publishing a new MultiPV list.
 * Reading each `multipv N` slot independently can then mix two iterations and
 * even duplicate a move (for example the old second choice plus the new one).
 * Only publish a complete, unique batch of settled scores sharing one UCI
 * depth/nodes generation. If the search ends mid-batch, the last complete
 * iteration remains the answer.
 */
export class CandidateCollector {
  private readonly pending = new Map<string, Map<number, EngineCandidate>>();
  private readonly latest = new Map<number, EngineCandidate>();
  private readonly requested: number;
  private complete: EngineCandidate[] = [];

  constructor(requested: number) {
    this.requested = requested;
  }

  accept(line: string): void {
    const record = parseUciRecord(line);
    if (!record || record.index > this.requested) return;
    this.latest.set(record.index, record.candidate);
    if (record.provisional || record.generation === null) return;

    let batch = this.pending.get(record.generation);
    if (!batch) {
      batch = new Map<number, EngineCandidate>();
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

  candidates(): EngineCandidate[] {
    if (this.complete.length) return this.complete;
    // Conservative fallback for engines that omit depth/nodes on info lines.
    const seen = new Set<string>();
    const unique: EngineCandidate[] = [];
    for (const [, candidate] of [...this.latest.entries()].sort(([left], [right]) => left - right)) {
      if (seen.has(candidate.move)) continue;
      seen.add(candidate.move);
      unique.push(candidate);
    }
    return unique;
  }
}

export function isWithinHalfOfBest(best: EngineScore, candidate: EngineScore): boolean {
  if (best.type !== 'cp' || candidate.type !== 'cp') return false;
  if (!Number.isFinite(best.value) || !Number.isFinite(candidate.value)) return false;
  return Math.abs(candidate.value - best.value) <= Math.abs(best.value) * 0.5;
}

/**
 * Keep the engine's first choice unless it would create a third occurrence.
 * In that case choose the first non-repeating candidate (engine ranking order)
 * whose score is within 50% of the first choice. If none qualifies, keep the
 * first choice and allow the draw rather than force a clearly inferior move.
 *
 * `createsThreefold` returns true/false for a UCI move, or null when the move
 * is not legal in the current position.
 */
export function chooseAiMove(
  primaryMove: string,
  candidates: readonly EngineCandidate[],
  createsThreefold: (uci: string) => boolean | null,
): string {
  if (createsThreefold(primaryMove) !== true) return primaryMove;

  const best = candidates.find((candidate) => candidate.move === primaryMove);
  if (!best) return primaryMove;

  for (const candidate of candidates) {
    if (candidate.move === primaryMove) continue;
    if (!isWithinHalfOfBest(best.score, candidate.score)) continue;
    if (createsThreefold(candidate.move) !== false) continue;
    return candidate.move;
  }
  return primaryMove;
}
