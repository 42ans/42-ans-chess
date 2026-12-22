/**
 * Pure placement rules for Lichess's in-board promotion chooser.
 * Kept free of browser globals so Node's test runner can execute it directly.
 */

export type PromotionRole = 'q' | 'r' | 'b' | 'n';
export type PromotionSide = 'w' | 'b';
export type PromotionOrientation = 'white' | 'black';

export interface PromotionOption {
  readonly role: PromotionRole;
  readonly label: string;
  readonly accessibleName: string;
}

/** Lichess order: queen, knight, rook, bishop. */
export const PROMOTION_OPTIONS: readonly PromotionOption[] = [
  { role: 'q', label: '后', accessibleName: '升变为后' },
  { role: 'n', label: '马', accessibleName: '升变为马' },
  { role: 'r', label: '车', accessibleName: '升变为车' },
  { role: 'b', label: '象', accessibleName: '升变为象' },
];

export interface PromotionChoicePlacement extends PromotionOption {
  readonly leftPercent: number;
  readonly topPercent: number;
}

export interface PromotionOverlayLayout {
  /** `top` stacks choices downward from the top promotion rank; `bottom` upward from the bottom rank. */
  readonly vertical: 'top' | 'bottom';
  readonly leftPercent: number;
  readonly choices: readonly PromotionChoicePlacement[];
}

const SQUARE_PERCENT = 12.5;

/**
 * Mirror lila's promotion layout for any board orientation, including a
 * black human at the top of an unflipped two-player board:
 * - the chooser sits in the destination file;
 * - rank 8 is the top row when White is at the bottom, rank 1 otherwise;
 * - the four 12.5% squares start at the promotion rank and extend inward.
 */
export function promotionOverlayLayout(
  side: PromotionSide,
  orientation: PromotionOrientation,
  destination: string,
): PromotionOverlayLayout {
  const file = destination.charCodeAt(0) - 'a'.charCodeAt(0);
  const fileIndex = file >= 0 && file < 8 ? file : 0;
  const visualColumn = orientation === 'white' ? fileIndex : 7 - fileIndex;
  const color = side === 'w' ? 'white' : 'black';
  const vertical = color === orientation ? 'top' : 'bottom';
  const leftPercent = visualColumn * SQUARE_PERCENT;
  return {
    vertical,
    leftPercent,
    choices: PROMOTION_OPTIONS.map((option, index) => ({
      ...option,
      leftPercent,
      topPercent: (vertical === 'top' ? index : 7 - index) * SQUARE_PERCENT,
    })),
  };
}
