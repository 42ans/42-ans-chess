/**
 * Combine Stockfish root rankings evaluated on several observation-only
 * hypotheses. Standard UCI accepts one position per search, so a ghost king
 * with five possible squares becomes five FEN searches. Borda points reward a
 * move that stays strong across worlds; missing from a world earns no points.
 */
import type { EngineCandidate } from './ai-move';

export interface EngineWorldResult {
  readonly move: string;
  readonly candidates: readonly EngineCandidate[];
  readonly elapsedMs: number;
}

interface Aggregate {
  readonly move: string;
  points: number;
  worlds: number;
  cpSum: number;
  cpCount: number;
  firstSeen: number;
}

function scoreValue(candidate: EngineCandidate | undefined): number {
  if (!candidate) return 0;
  const { type, value } = candidate.score;
  if (!Number.isFinite(value)) return 0;
  // Mate is categorical. Centipawns retain ordering for tie-breaks only.
  if (type === 'mate') return value > 0 ? 100_000 - value : -100_000 - value;
  return Math.max(-10_000, Math.min(10_000, value));
}

export function aggregateWorldRankings(results: readonly EngineWorldResult[]): string[] {
  const stats = new Map<string, Aggregate>();
  let firstSeen = 0;
  for (const result of results) {
    const ordered: EngineCandidate[] = [];
    const seen = new Set<string>();
    const primaryCandidate = result.candidates.find((candidate) => candidate.move === result.move);
    for (const candidate of [
      ...(primaryCandidate ? [] : [{ move: result.move, score: { type: 'cp' as const, value: 0 } }]),
      ...(primaryCandidate ? [primaryCandidate] : []),
      ...result.candidates,
    ]) {
      if (!candidate.move || seen.has(candidate.move)) continue;
      seen.add(candidate.move);
      ordered.push(candidate);
    }
    const count = ordered.length;
    ordered.forEach((candidate, index) => {
      let entry = stats.get(candidate.move);
      if (!entry) {
        entry = { move: candidate.move, points: 0, worlds: 0, cpSum: 0, cpCount: 0, firstSeen: firstSeen++ };
        stats.set(candidate.move, entry);
      }
      entry.points += count - index;
      entry.worlds += 1;
      entry.cpSum += scoreValue(candidate);
      entry.cpCount += 1;
    });
  }
  return [...stats.values()]
    .sort(
      (left, right) =>
        right.points - left.points ||
        right.worlds - left.worlds ||
        right.cpSum / right.cpCount - left.cpSum / left.cpCount ||
        left.firstSeen - right.firstSeen,
    )
    .map((entry) => entry.move);
}
