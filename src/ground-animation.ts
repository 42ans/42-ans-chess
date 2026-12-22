/**
 * Whether Chessground may animate a position update by diffing piece sets.
 *
 * Chessground infers each move by pairing a newly visible piece with the
 * nearest missing piece of the same colour and type. That is reliable for a
 * fully visible board, where changes come from real moves, but not under fog:
 * visibility changes can independently hide one piece and reveal another,
 * making the inference draw an impossible slide between unrelated squares.
 *
 * Real moves must still animate. Human moves already have Chessground's own
 * optimistic animation in flight when fog is reconciled. For an AI move that
 * the viewer actually observed, we start the animation explicitly with
 * `ground.move` from the previously visible position, then reconcile fog from
 * a snapshot without letting the diff engine invent extra moves. Hidden AI
 * moves, visibility-only changes and reveals snap.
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

/**
 * Start an explicit AI move animation only when it is both enabled and was
 * genuinely visible to the viewer. Human moves are already animated by
 * Chessground's drag/select handling and must not be started twice.
 */
export function shouldAnimateObservedAiMove(
  motionEnabled: boolean,
  moverIsAi: boolean,
  observedByViewer: boolean,
): boolean {
  return motionEnabled && moverIsAi && observedByViewer;
}
