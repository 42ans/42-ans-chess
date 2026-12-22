/**
 * Pure rules for dismissing the setup dialog.
 *
 * Before the first game exists, the draft on the page is not a playable game:
 * closing the mandatory setup would expose draft player names and a frozen
 * board. Only an established game gives the dialog somewhere to return to.
 */

export const SETUP_REQUIRED_MESSAGE = '请先完成对局设置并开始对局。';

export function canDismissSetup(hasActiveGame: boolean): boolean {
  return hasActiveGame;
}
