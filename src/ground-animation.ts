/**
 * Whether Chessground may animate a position update by diffing piece sets.
 *
 * Chessground infers each move by pairing a newly visible piece with the
 * nearest missing piece of the same colour and type. That is reliable for a
 * fully visible board, where changes come from real moves, but not under fog:
 * visibility changes can independently hide one piece and reveal another,
 * making the inference draw an impossible slide between unrelated squares.
 *
 * Therefore updates are animated only when both the previously displayed board
 * and the next displayed board are fully visible. Fogged snapshots, transitions
 * into or out of fog, and reveals snap. Human drag/drop feedback is separate
 * from this snapshot diff and remains available.
 */

/** Whether the displayed position is a fog-limited observation on this frame. */
export function groundDisplaysFog(viewerUsesFog: boolean, revealed: boolean): boolean {
  return viewerUsesFog && !revealed;
}

/**
 * `previousFogged` covers leaving fog (hot-seat perspective change, reveal);
 * `nextFogged` covers entering or staying in a fogged observation.
 */
export function shouldSnapGround(
  immediate: boolean,
  previousFogged: boolean,
  nextFogged: boolean,
): boolean {
  return immediate || previousFogged || nextFogged;
}
