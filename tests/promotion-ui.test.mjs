import assert from 'node:assert/strict';
import {
  PROMOTION_OPTIONS,
  promotionOverlayLayout,
} from '../src/promotion-ui.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

check('Lichess promotion choices and accessible names use queen, knight, rook, bishop order', () => {
  assert.deepEqual(PROMOTION_OPTIONS.map((option) => option.role), ['q', 'n', 'r', 'b']);
  assert.deepEqual(PROMOTION_OPTIONS.map((option) => option.label), ['后', '马', '车', '象']);
  assert.deepEqual(
    PROMOTION_OPTIONS.map((option) => option.accessibleName),
    ['升变为后', '升变为马', '升变为车', '升变为象'],
  );
});

check('White promoting at the bottom stacks down from the top rank in the destination file', () => {
  const layout = promotionOverlayLayout('w', 'white', 'h8');
  assert.equal(layout.vertical, 'top');
  assert.equal(layout.leftPercent, 87.5);
  assert.deepEqual(layout.choices.map((choice) => [choice.role, choice.topPercent, choice.leftPercent]), [
    ['q', 0, 87.5],
    ['n', 12.5, 87.5],
    ['r', 25, 87.5],
    ['b', 37.5, 87.5],
  ]);

  const e8 = promotionOverlayLayout('w', 'white', 'e8');
  assert.equal(e8.leftPercent, 50);
  assert.equal(e8.vertical, 'top');
});

check('Black promoting at the bottom of a flipped board uses the mirrored file from the top', () => {
  const layout = promotionOverlayLayout('b', 'black', 'g1');
  assert.equal(layout.vertical, 'top');
  assert.equal(layout.leftPercent, 12.5);
  assert.deepEqual(layout.choices.map((choice) => choice.topPercent), [0, 12.5, 25, 37.5]);
});

check('A player at the top gets the chooser rising from the bottom promotion rank', () => {
  const whiteOnBlack = promotionOverlayLayout('w', 'black', 'a8');
  assert.equal(whiteOnBlack.vertical, 'bottom');
  assert.equal(whiteOnBlack.leftPercent, 87.5);
  assert.deepEqual(whiteOnBlack.choices.map((choice) => choice.topPercent), [87.5, 75, 62.5, 50]);

  const blackOnWhite = promotionOverlayLayout('b', 'white', 'h1');
  assert.equal(blackOnWhite.vertical, 'bottom');
  assert.equal(blackOnWhite.leftPercent, 87.5);
  assert.deepEqual(blackOnWhite.choices.map((choice) => choice.topPercent), [87.5, 75, 62.5, 50]);
});

check('every choice stays inside the board and uses the same file column', () => {
  for (const side of ['w', 'b']) {
    for (const orientation of ['white', 'black']) {
      for (const destination of ['a8', 'e8', 'h8', 'a1', 'e1', 'h1']) {
        const layout = promotionOverlayLayout(side, orientation, destination);
        assert.ok(layout.leftPercent >= 0 && layout.leftPercent <= 87.5);
        for (const choice of layout.choices) {
          assert.equal(choice.leftPercent, layout.leftPercent);
          assert.ok(choice.topPercent >= 0 && choice.topPercent <= 87.5);
        }
      }
    }
  }
});

console.log(`\n${checks} promotion-ui checks passed`);
