/** Who is watching the board, independent of who is allowed to move. */

export type PerspectiveSide = 'w' | 'b';
export type PerspectiveOrientation = 'white' | 'black';

export interface PerspectiveSetup {
  w: { kind: 'human' | 'ai' };
  b: { kind: 'human' | 'ai' };
}

/** Black AI against a human is shown from the human's side of the board. */
export function boardOrientation(setup: PerspectiveSetup | null): PerspectiveOrientation {
  if (setup && setup.w.kind === 'ai' && setup.b.kind === 'human') return 'black';
  return 'white';
}

/**
 * - One human: the board always shows that human's private view.
 * - Two humans: hot-seat view follows the side to move.
 * - No humans (AI vs AI): the board always shows White's view, including during
 *   Black's turns. Switching to Black's fog every reply is only flicker, not a
 *   human player's perspective.
 */
export function viewingSide(setup: PerspectiveSetup | null, turn: PerspectiveSide): PerspectiveSide {
  if (!setup) return 'w';
  const humans = (['w', 'b'] as const).filter((side) => setup[side].kind === 'human');
  if (humans.length === 0) return 'w';
  if (humans.length === 1) return humans[0];
  return turn;
}
