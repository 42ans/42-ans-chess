import { getKeyAtDomPos } from '@lichess-org/chessground/board';
import type { Key } from '@lichess-org/chessground/types';

export interface PointerBoardBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type PointerBoardOrientation = 'white' | 'black';

/**
 * Resolve the square from the pointer's client coordinates and the actual
 * rendered board rectangle. This deliberately uses Chessground's own lookup:
 * the hover hint and the click/drag destination must be derived from the same
 * pointer position, never from whichever square a CSS :hover selector happens
 * to hit in a separately positioned layer.
 */
export function squareAtClientPoint(
  bounds: PointerBoardBounds,
  orientation: PointerBoardOrientation,
  clientX: number,
  clientY: number,
): Key | undefined {
  return getKeyAtDomPos([clientX, clientY], orientation === 'white', bounds as DOMRectReadOnly);
}

/**
 * Largest CSS width no greater than availableCssWidth whose device-pixel
 * size is a whole multiple of eight. All eight columns then occupy the same
 * integral number of device pixels. The returned width is the single size
 * given to the frame; every board layer fills that frame instead of applying
 * a second, independent CSS/device-pixel rounding step.
 */
export function deviceAlignedBoardWidth(availableCssWidth: number, dpr: number): number {
  if (!Number.isFinite(availableCssWidth) || availableCssWidth <= 0 || !Number.isFinite(dpr) || dpr <= 0) {
    return 0;
  }
  const devicePixels = Math.floor((availableCssWidth * dpr) / 8) * 8;
  return devicePixels / dpr;
}
