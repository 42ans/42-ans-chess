import assert from 'node:assert/strict';
import { aggregateWorldRankings } from '../src/ai-ensemble.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const cp = (move, value) => ({ move, score: { type: 'cp', value } });
const world = (move, candidates) => ({ move, candidates, elapsedMs: 10 });

check('one hypothesis preserves the engine order and removes duplicates', () => {
  assert.deepEqual(aggregateWorldRankings([world('e2e4', [cp('e2e4', 30), cp('d2d4', 20), cp('e2e4', 30), cp('g1f3', 5)])]), [
    'e2e4',
    'd2d4',
    'g1f3',
  ]);
});

check('five worlds elect a move that ranks consistently instead of a one-world outlier', () => {
  const results = [
    world('a2a3', [cp('a2a3', 900), cp('b2b3', 100)]),
    world('b2b3', [cp('b2b3', 500), cp('a2a3', 300)]),
    world('b2b3', [cp('b2b3', 400), cp('a2a3', 250)]),
    world('b2b3', [cp('b2b3', 350), cp('a2a3', 240)]),
    world('b2b3', [cp('b2b3', 320), cp('a2a3', 230)]),
  ];
  const ranking = aggregateWorldRankings(results);
  assert.equal(ranking[0], 'b2b3');
  assert.equal(ranking[1], 'a2a3');
});

check('a move missing from most worlds loses to a broadly available move', () => {
  const results = [
    world('a2a3', [cp('a2a3', 999)]),
    world('b2b3', [cp('b2b3', 1), cp('c2c3', 0)]),
    world('b2b3', [cp('b2b3', 1), cp('c2c3', 0)]),
    world('c2c4', [cp('c2c4', 1), cp('b2b3', 0)]),
    world('c2c4', [cp('c2c4', 1), cp('b2b3', 0)]),
  ];
  assert.equal(aggregateWorldRankings(results)[0], 'b2b3');
});

check('equal Borda points use average score including signed mate values as tie-break', () => {
  const results = [
    world('a2a3', [cp('a2a3', 50), cp('b2b3', 20)]),
    world('b2b3', [cp('b2b3', 500), cp('a2a3', 10)]),
  ];
  // Each move has 2+1 = 3 points and appears in both worlds. b2b3 has the
  // higher average score, 260 versus 30.
  assert.deepEqual(aggregateWorldRankings(results), ['b2b3', 'a2a3']);
});

console.log(`\n${checks} ai-ensemble checks passed`);
