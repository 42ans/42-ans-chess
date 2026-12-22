import assert from 'node:assert/strict';
import { boardOrientation, viewingSide } from '../src/perspective.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const setup = (w, b) => ({ w: { kind: w }, b: { kind: b } });

check('AI vs AI always keeps the white perspective on both turns', () => {
  const bothAi = setup('ai', 'ai');
  assert.equal(viewingSide(bothAi, 'w'), 'w');
  assert.equal(viewingSide(bothAi, 'b'), 'w');
  assert.equal(boardOrientation(bothAi), 'white');
});

check('one human always sees their own side and orientation', () => {
  const humanWhite = setup('human', 'ai');
  assert.equal(viewingSide(humanWhite, 'w'), 'w');
  assert.equal(viewingSide(humanWhite, 'b'), 'w');
  assert.equal(boardOrientation(humanWhite), 'white');

  const humanBlack = setup('ai', 'human');
  assert.equal(viewingSide(humanBlack, 'w'), 'b');
  assert.equal(viewingSide(humanBlack, 'b'), 'b');
  assert.equal(boardOrientation(humanBlack), 'black');
});

check('two humans follow the side to move for the hot-seat fog view', () => {
  const hotSeat = setup('human', 'human');
  assert.equal(viewingSide(hotSeat, 'w'), 'w');
  assert.equal(viewingSide(hotSeat, 'b'), 'b');
  assert.equal(boardOrientation(hotSeat), 'white');
});

check('the pre-game preview uses white until a game setup is active', () => {
  assert.equal(viewingSide(null, 'b'), 'w');
  assert.equal(boardOrientation(null), 'white');
});

console.log(`\n${checks} perspective checks passed`);
