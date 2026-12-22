import assert from 'node:assert/strict';
import { deviceAlignedBoardWidth, squareAtClientPoint } from '../src/board-geometry.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

check('board width stays within the column and occupies whole eight-pixel device-pixel bands', () => {
  for (const dpr of [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5]) {
    for (const available of [360, 392.4, 632, 792, 793.333]) {
      const width = deviceAlignedBoardWidth(available, dpr);
      assert.ok(width > 0 && width <= available + 1e-9, `width ${width} exceeds ${available} at dpr ${dpr}`);
      const devicePixels = width * dpr;
      assert.ok(Math.abs(devicePixels - Math.round(devicePixels)) < 1e-7, `non-integral device width ${devicePixels}`);
      assert.equal(Math.round(devicePixels) % 8, 0, `device width ${devicePixels} is not divisible by eight`);
      assert.ok(Math.floor((available * dpr) / 8) * 8 >= Math.round(devicePixels), 'snapped width grew past the column');
    }
  }
  assert.equal(deviceAlignedBoardWidth(792, 1), 792);
  assert.equal(deviceAlignedBoardWidth(792, 1.25), 787.2);
  assert.equal(deviceAlignedBoardWidth(0, 1), 0);
  assert.equal(deviceAlignedBoardWidth(792, 0), 0);
});

check('pointer hit test matches every square center on a fractional-DPR board box for both orientations', () => {
  const bounds = { left: 150.40625, top: 115.5, width: 787.1875, height: 787.1875 };
  const files = 'abcdefgh';
  for (const orientation of ['white', 'black']) {
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 8; column += 1) {
        const x = bounds.left + ((column + 0.5) * bounds.width) / 8;
        const y = bounds.top + ((row + 0.5) * bounds.height) / 8;
        const file = orientation === 'white' ? column : 7 - column;
        const rank = orientation === 'white' ? 7 - row : row;
        assert.equal(squareAtClientPoint(bounds, orientation, x, y), `${files[file]}${rank + 1}`);
      }
    }
  }
});

check('pointer hit test includes the top-left edge, excludes the opposite edge and rejects outside points', () => {
  const bounds = { left: 150.40625, top: 115.5, width: 787.1875, height: 787.1875 };
  assert.equal(squareAtClientPoint(bounds, 'white', bounds.left, bounds.top), 'a8');
  assert.equal(squareAtClientPoint(bounds, 'black', bounds.left, bounds.top), 'h1');
  assert.equal(squareAtClientPoint(bounds, 'white', bounds.left + bounds.width - 0.001, bounds.top + bounds.height - 0.001), 'h1');
  assert.equal(squareAtClientPoint(bounds, 'white', bounds.left + bounds.width, bounds.top + 10), undefined);
  assert.equal(squareAtClientPoint(bounds, 'white', bounds.left + 10, bounds.top + bounds.height), undefined);
  assert.equal(squareAtClientPoint(bounds, 'white', bounds.left - 0.001, bounds.top + 10), undefined);
  assert.equal(squareAtClientPoint(bounds, 'black', bounds.left, bounds.top + bounds.height), undefined);
});

console.log(`\n${checks} board-geometry checks passed`);
