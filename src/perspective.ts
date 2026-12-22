/** Who is watching the board, independent of who is allowed to move. */

export type PerspectiveSide = 'w' | 'b';
export type PerspectiveOrientation = 'white' | 'black';

export interface PerspectiveSetup {
  w: { kind: 'human' | 'ai' };
  b: { kind: 'human' | 'ai' };
}

/** Let the mover see their own completed move before the hot-seat handoff. */
export const HOT_SEAT_PERSPECTIVE_DELAY_MS = 800;

export interface PerspectiveScheduler {
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
}

const defaultScheduler: PerspectiveScheduler = {
  setTimeout(callback, delayMs) {
    return globalThis.setTimeout(callback, delayMs) as unknown as number;
  },
  clearTimeout(handle) {
    globalThis.clearTimeout(handle);
  },
};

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

/** Only local human-vs-human play needs a delayed hot-seat handoff. */
export function usesHotSeatPerspective(setup: PerspectiveSetup | null): boolean {
  return setup !== null && setup.w.kind === 'human' && setup.b.kind === 'human';
}

/**
 * Hot-seat presentation state. A completed human move holds the mover's view
 * for 800 ms so they can see their own move before the next player's private
 * fog/history replaces it. AI and single-human games switch immediately.
 * Callers cancel explicitly when another action (undo, resign, dialog, new
 * game) supersedes the pending handoff.
 */
export class HotSeatPerspectiveHandoff {
  private held: PerspectiveSide | null = null;
  private timer: number | null = null;
  private generation = 0;

  private readonly scheduler: PerspectiveScheduler;

  constructor(scheduler: PerspectiveScheduler = defaultScheduler) {
    this.scheduler = scheduler;
  }

  get switching(): boolean {
    return this.timer !== null;
  }

  view(setup: PerspectiveSetup | null, turn: PerspectiveSide): PerspectiveSide {
    return this.held ?? viewingSide(setup, turn);
  }

  /** Returns true when a delayed handoff was scheduled. */
  holdMover(setup: PerspectiveSetup | null, mover: PerspectiveSide, onSwitch: () => void): boolean {
    this.cancel();
    if (!usesHotSeatPerspective(setup)) return false;
    const generation = this.generation;
    this.held = mover;
    this.timer = this.scheduler.setTimeout(() => {
      if (generation !== this.generation) return;
      this.timer = null;
      this.held = null;
      onSwitch();
    }, HOT_SEAT_PERSPECTIVE_DELAY_MS);
    return true;
  }

  cancel(): void {
    this.generation += 1;
    if (this.timer !== null) {
      this.scheduler.clearTimeout(this.timer);
      this.timer = null;
    }
    this.held = null;
  }
}
