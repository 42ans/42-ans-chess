import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  CandidateCollector,
  chooseAiMove,
  isWithinHalfOfBest,
  parseUciCandidate,
} from '../src/ai-move.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const cp = (move, value) => ({ move, score: { type: 'cp', value } });
const mate = (move, value) => ({ move, score: { type: 'mate', value } });

check('parses a negative MultiPV centipawn score and its first root move', () => {
  assert.deepEqual(
    parseUciCandidate('info depth 12 seldepth 20 multipv 2 score cp -150 nodes 9 nps 9 pv d2d4 d7d5'),
    { index: 2, candidate: cp('d2d4', -150) },
  );
});

check('defaults a line without multipv to the first line', () => {
  assert.deepEqual(
    parseUciCandidate('info depth 1 score cp 25 pv e2e4 e7e5'),
    { index: 1, candidate: cp('e2e4', 25) },
  );
});

check('parses mate scores and ignores bounds, strings and move-less lines', () => {
  assert.deepEqual(
    parseUciCandidate('info multipv 3 score mate -2 pv h7h8q'),
    { index: 3, candidate: mate('h7h8q', -2) },
  );
  assert.equal(parseUciCandidate('info multipv 1 score cp 30 upperbound pv e2e4'), null);
  assert.equal(parseUciCandidate('info string score cp 30 pv e2e4'), null);
  assert.equal(parseUciCandidate('info depth 5 score cp 30 nodes 50'), null);
});

check('collector commits a complete Stockfish-style MultiPV batch', () => {
  const collector = new CandidateCollector(2);
  collector.accept('info depth 5 seldepth 10 time 100 nodes 50 score cp 10 nps 5 multipv 1 pv d2d4 d7d5');
  collector.accept('info depth 5 seldepth 10 time 100 nodes 50 score cp 9 nps 5 multipv 2 pv g1f3 d7d5');
  assert.deepEqual(collector.candidates(), [cp('d2d4', 10), cp('g1f3', 9)]);
});

check('collector keeps the last complete batch when a new Stockfish iteration is cut off', () => {
  const collector = new CandidateCollector(3);
  for (const line of [
    'info depth 24 seldepth 42 multipv 1 score cp 21 nodes 100 nps 10 pv e2e4 e7e5',
    'info depth 24 seldepth 40 multipv 2 score cp 20 nodes 100 nps 10 pv g1f3 d7d5',
    'info depth 24 seldepth 38 multipv 3 score cp 19 nodes 100 nps 10 pv d2d4 g8f6',
    'info depth 25 seldepth 45 multipv 1 score cp 25 nodes 120 nps 10 pv e2e4 c7c5',
    'info depth 25 seldepth 41 multipv 2 score cp 24 nodes 120 nps 10 pv e2e4 e7e5',
  ]) collector.accept(line);
  assert.deepEqual(collector.candidates(), [cp('e2e4', 21), cp('g1f3', 20), cp('d2d4', 19)]);
});

check('collector never publishes a batch containing duplicate moves or provisional bounds', () => {
  const collector = new CandidateCollector(3);
  for (const line of [
    'info depth 8 seldepth 10 multipv 1 score cp -100 nodes 500 nps 5 pv a2a3 a7a6',
    'info depth 8 seldepth 10 multipv 2 score cp -150 nodes 500 nps 5 pv b2b3 b7b6',
    'info depth 8 seldepth 10 multipv 3 score cp -180 nodes 500 nps 5 pv c2c3 c7c6',
    'info depth 9 seldepth 10 multipv 1 score cp -90 nodes 600 nps 5 pv a2a3 a7a6',
    'info depth 9 seldepth 10 multipv 2 score cp -140 nodes 600 nps 5 pv b2b3 b7b6',
    'info depth 9 seldepth 10 multipv 3 score cp -140 nodes 600 nps 5 pv b2b3 b7b6',
    'info depth 10 seldepth 10 multipv 1 score cp -80 nodes 700 nps 5 pv a2a3 a7a6',
  ]) collector.accept(line);
  assert.deepEqual(collector.candidates(), [cp('a2a3', -100), cp('b2b3', -150), cp('c2c3', -180)]);
});

check('collector fallback without generation metadata remains unique', () => {
  const collector = new CandidateCollector(3);
  collector.accept('info multipv 1 score cp 4 pv a2a3');
  collector.accept('info multipv 2 score cp 3 pv a2a3');
  collector.accept('info multipv 3 score cp -2 pv b2b3');
  assert.deepEqual(collector.candidates(), [cp('a2a3', 4), cp('b2b3', -2)]);
});

check('accepts both boundaries around a positive first score', () => {
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 100 }, { type: 'cp', value: 50 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 100 }, { type: 'cp', value: 150 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 100 }, { type: 'cp', value: 49 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 100 }, { type: 'cp', value: 151 }), false);
});

check('uses the magnitude of a negative first score as the 50% baseline', () => {
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -100 }, { type: 'cp', value: -50 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -100 }, { type: 'cp', value: -150 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -100 }, { type: 'cp', value: -151 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -200 }, { type: 'cp', value: -300 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -200 }, { type: 'cp', value: -301 }), false);
});

check('does not turn negative scores into a reversed or negative tolerance', () => {
  // An inferior engine move has a more negative score. It must still be rejected
  // once it is more than 50% worse than the first choice.
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -10 }, { type: 'cp', value: -16 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: -10 }, { type: 'cp', value: -15 }), true);
});

check('zero first score allows only another zero centipawn score', () => {
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 0 }, { type: 'cp', value: 0 }), true);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 0 }, { type: 'cp', value: -1 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 0 }, { type: 'cp', value: 1 }), false);
});

check('mate scores and non-finite values never qualify for a percentage swap', () => {
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: 100 }, { type: 'mate', value: 2 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'mate', value: 2 }, { type: 'cp', value: 100 }), false);
  assert.equal(isWithinHalfOfBest({ type: 'cp', value: Number.NaN }, { type: 'cp', value: 0 }), false);
});

check('keeps the primary move when it does not repeat, even if another is close', () => {
  const calls = [];
  const picked = chooseAiMove('e2e4', [cp('e2e4', 100), cp('d2d4', 99)], (move) => {
    calls.push(move);
    return false;
  });
  assert.equal(picked, 'e2e4');
  assert.deepEqual(calls, ['e2e4']);
});

check('switches to the first close non-repeating candidate in engine order', () => {
  const picked = chooseAiMove(
    'g1f3',
    [cp('g1f3', 100), cp('b1c3', 90), cp('e2e4', 70), cp('d2d4', 60)],
    (move) => (move === 'g1f3' || move === 'b1c3' ? true : false),
  );
  assert.equal(picked, 'e2e4');
});

check('skips repeating, too-distant, illegal and mate alternatives', () => {
  const picked = chooseAiMove(
    'g1f3',
    [cp('g1f3', 100), cp('b1c3', 60), cp('d2d4', 49), mate('e2e4', 1), cp('c2c4', 80)],
    (move) => {
      if (move === 'g1f3') return true;
      if (move === 'b1c3') return true;
      if (move === 'c2c4') return null;
      return false;
    },
  );
  assert.equal(picked, 'g1f3');
});

check('negative scores: -150 is eligible for -100, but -160 is not', () => {
  const accepted = chooseAiMove('a2a3', [cp('a2a3', -100), cp('b2b3', -150)], (move) => move === 'a2a3');
  assert.equal(accepted, 'b2b3');
  const rejected = chooseAiMove('a2a3', [cp('a2a3', -100), cp('b2b3', -160)], (move) => move === 'a2a3');
  assert.equal(rejected, 'a2a3');
});

check('zero baseline only swaps to a non-repeating zero-score move', () => {
  const zero = chooseAiMove('a2a3', [cp('a2a3', 0), cp('b2b3', 0)], (move) => move === 'a2a3');
  assert.equal(zero, 'b2b3');
  const nonzero = chooseAiMove('a2a3', [cp('a2a3', 0), cp('b2b3', -1)], (move) => move === 'a2a3');
  assert.equal(nonzero, 'a2a3');
});

check('keeps the primary choice if its scored candidate is absent or it is mate-scored', () => {
  assert.equal(chooseAiMove('g1f3', [cp('b1c3', 100)], () => true), 'g1f3');
  assert.equal(chooseAiMove('g1f3', [mate('g1f3', 2), cp('b1c3', 100)], () => true), 'g1f3');
});

check('chess.js confirms the candidate would create a real third occurrence and undo restores state', () => {
  const chess = new Chess();
  for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1']) chess.move(move);
  const before = chess.fen();
  const historyLength = chess.history().length;

  chess.move('f6g8');
  assert.equal(chess.isThreefoldRepetition(), true);
  chess.undo();
  assert.equal(chess.fen(), before);
  assert.equal(chess.history().length, historyLength);

  chess.move('b8c6');
  assert.equal(chess.isThreefoldRepetition(), false);
  chess.undo();
  assert.equal(chess.fen(), before);
  assert.equal(chess.history().length, historyLength);
});

console.log(`1..${checks}`);
