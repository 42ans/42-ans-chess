import assert from 'node:assert/strict';
import {
  groundDisplaysFog,
  shouldAnimateObservedAiMove,
  shouldSnapGround,
} from '../src/ground-animation.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

check('only an active, unrevealed fog view is a fogged observation', () => {
  assert.equal(groundDisplaysFog(false, false), false);
  assert.equal(groundDisplaysFog(false, true), false);
  assert.equal(groundDisplaysFog(true, false), true);
  assert.equal(groundDisplaysFog(true, true), false);
});

check('fully visible snapshots keep normal Chessground move animation', () => {
  assert.equal(shouldSnapGround(false, false, false), false);
});

check('fogged moves and visibility changes never enter diff animation', () => {
  assert.equal(shouldSnapGround(false, false, true), true);
  assert.equal(shouldSnapGround(false, true, true), true);
});

check('leaving fog for another perspective or the final reveal snaps', () => {
  assert.equal(shouldSnapGround(false, true, false), true);
});

check('explicit immediate updates always snap, even with animation enabled', () => {
  assert.equal(shouldSnapGround(true, false, false), true);
  assert.equal(shouldSnapGround(true, true, false), true);
});

check('observed AI moves animate unless motion is reduced or the mover is human', () => {
  assert.equal(shouldAnimateObservedAiMove(true, true, true), true);
  assert.equal(shouldAnimateObservedAiMove(false, true, true), false);
  assert.equal(shouldAnimateObservedAiMove(true, false, true), false);
  assert.equal(shouldAnimateObservedAiMove(true, true, false), false);
});

console.log(`\n${checks} ground-animation checks passed`);
