import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  applyResolvedMove,
  beginFogTurn,
  cloneFogState,
  createFogState,
  createObservedFen,
  createStartingFog,
  fogValue,
  guessGhostKingSquares,
  getApparentMoves,
  indexToSquare,
  isMoveObservedBy,
  isVisibleFor,
  publicSan,
  resolveFogIntent,
  resolveClearIntent,
  squareToIndex,
} from '../src/fog-chess.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const idx = squareToIndex;
const sq = (index, value, state, side) => {
  state[side][idx(index)] = value;
};
const targets = (chess, state, side, from) =>
  getApparentMoves(chess, state, side)
    .filter((move) => move.from === from)
    .map((move) => move.to);
const hasMove = (chess, state, side, from, to) =>
  getApparentMoves(chess, state, side).some((move) => move.from === from && move.to === to);

check('opening fog: each side sees its own first three ranks and every square beyond starts at two', () => {
  const chess = new Chess();
  const state = createStartingFog(chess);
  for (let rank = 0; rank < 8; rank += 1) {
    for (const file of 'abcdefgh') {
      const square = `${file}${rank + 1}`;
      assert.equal(fogValue(state, 'w', idx(square)), rank <= 2 ? 0 : 2, `white view of ${square}`);
      assert.equal(fogValue(state, 'b', idx(square)), rank >= 5 ? 0 : 2, `black view of ${square}`);
    }
  }
  assert.equal(isVisibleFor(state, 'w', idx('e4')), false, 'white cannot see beyond its third rank yet');
  assert.equal(isVisibleFor(state, 'w', idx('e8')), false, 'the enemy home rank is hidden from white');
  assert.equal(isVisibleFor(state, 'b', idx('e7')), true, 'black knows its own pawns when its first turn begins');
  assert.equal(isVisibleFor(state, 'b', idx('e4')), false, 'black sees white as hidden while white is in the centre');
  assert.equal(fogValue(state, 'w', idx('d3')), 0, 'the third rank is part of the visible opening area');
  assert.equal(fogValue(state, 'w', idx('a4')), 2, 'the fourth rank is already fully obscured');
});

check('each side advances only its own fog at its own turn start, capped at two', () => {
  const chess = new Chess();
  chess.load('7k/8/8/8/8/8/4P3/7K w - - 0 1');
  let state = createFogState();
  for (const side of ['w', 'b']) state[side].fill(2);
  beginFogTurn(state, 'w', chess);
  assert.equal(fogValue(state, 'w', idx('h1')), 0);
  assert.equal(fogValue(state, 'b', idx('h8')), 2, "black's map was untouched");
  assert.equal(fogValue(state, 'b', idx('a1')), 2, "black's map was untouched");
  assert.equal(fogValue(state, 'w', idx('e2')), 0);
  assert.equal(fogValue(state, 'w', idx('e3')), 0);
  assert.equal(fogValue(state, 'w', idx('e4')), 2, 'a square two ranks away is not an adjacent clear');
  assert.equal(fogValue(state, 'w', idx('a8')), 2, "black's baseline is not automatically clear for white");
  assert.equal(fogValue(state, 'w', idx('h8')), 2);
  for (let i = 0; i < 12; i += 1) beginFogTurn(state, 'w', chess);
  assert.equal(fogValue(state, 'w', idx('a1')), 1, 'other baseline squares rise only to dim while the king stays at home');
  assert.ok(Math.max(...state.w.slice(0, 8)) <= 1, 'white baseline never reaches two while occupied');
  for (let i = 0; i < 12; i += 1) beginFogTurn(state, 'b', chess);
  assert.equal(fogValue(state, 'w', idx('a7')), 2);
  assert.equal(fogValue(state, 'w', idx('a1')), 1);
  assert.ok(Math.max(...state.b.slice(56, 64)) <= 1, 'black king on rank eight caps the black baseline');
});

check('baseline caps at one only while one of that side\'s pieces occupies it', () => {
  const chess = new Chess();
  const state = createFogState();
  state.b.fill(2);
  state.w.fill(2);
  beginFogTurn(state, 'w', chess);
  beginFogTurn(state, 'b', chess);
  assert.ok(Math.max(...state.w.slice(0, 8)) <= 1);
  assert.ok(Math.max(...state.b.slice(56, 64)) <= 1);
  assert.equal(isVisibleFor(state, 'w', idx('a1')), true);
  assert.equal(isVisibleFor(state, 'w', idx('a8')), false);
  assert.equal(isVisibleFor(state, 'b', idx('a8')), true);
  assert.equal(isVisibleFor(state, 'b', idx('a1')), false);
});

check('without any piece on its own baseline, that baseline can reach fog two and be hidden', () => {
  const chess = new Chess('7k/8/8/8/8/8/4K3/8 w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  beginFogTurn(state, 'w', chess);
  assert.equal(fogValue(state, 'w', idx('e1')), 0, 'adjacent to the king on e2');
  assert.equal(fogValue(state, 'w', idx('a1')), 2, 'far part of the now empty baseline can go dark');
  assert.equal(isVisibleFor(state, 'w', idx('a1')), false);
  assert.equal(fogValue(state, 'w', idx('a2')), 2);
});

check('a piece returning to its baseline lowers already-dark baseline squares to one immediately', () => {
  const chess = new Chess('7k/8/8/8/8/8/4K3/8 w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  beginFogTurn(state, 'w', chess);
  assert.equal(fogValue(state, 'w', idx('a1')), 2);
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'e2', to: 'e1' });
  assert.ok(resolved);
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'e1');
  assert.equal(fogValue(state, 'w', idx('e1')), 0, 'landing is clear');
  assert.equal(fogValue(state, 'w', idx('a1')), 1, 'other baseline squares can be dim but not dark');
  assert.ok(state.w.slice(0, 8).every((value) => value <= 1));
});

check('sliding targets treat fog-2 as empty and stop at visible pieces only', () => {
  const chess = new Chess('7k/8/8/8/p7/8/8/R6K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  sq('a1', 0, state, 'w');
  sq('h1', 0, state, 'w');
  sq('h8', 1, state, 'w');
  const dark = targets(chess, state, 'w', 'a1');
  assert.ok(dark.includes('a3'), 'empty dark square is offered');
  assert.ok(dark.includes('a4'), 'hidden enemy square is treated as empty');
  assert.ok(dark.includes('a6'), 'ray continues through the hidden enemy');
  sq('a4', 1, state, 'w');
  const visible = targets(chess, state, 'w', 'a1');
  assert.ok(visible.includes('a3'));
  assert.ok(visible.includes('a4'), 'visible enemy can be captured');
  assert.ok(!visible.includes('a5'), 'a visible enemy stops the offered ray');
  assert.ok(!visible.includes('a6'));
});

check('hidden slider interception captures the first enemy, stops short and clears only the actual path', () => {
  const chess = new Chess('7k/8/8/8/p7/8/8/R6K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['a1', 'a2', 'h1']) sq(square, 0, state, 'w');
  sq('h8', 1, state, 'w');
  const intent = { from: 'a1', to: 'a6' };
  const resolved = resolveFogIntent(chess, state, 'w', intent);
  assert.equal(resolved.to, 'a4');
  assert.equal(resolved.intercepted, true);
  assert.deepEqual(resolved.trajectory, ['a1', 'a2', 'a3', 'a4']);
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'a4');
  assert.equal(move.captured, 'p');
  assert.equal(chess.get('a4')?.type, 'r');
  assert.equal(chess.get('a6'), undefined);
  for (const square of ['a1', 'a2', 'a3', 'a4']) assert.equal(fogValue(state, 'w', idx(square)), 0);
  assert.equal(fogValue(state, 'w', idx('a5')), 2, 'the unvisited tail is not cleared');
  assert.equal(fogValue(state, 'w', idx('a6')), 2);
  assert.equal(state.b[idx('a4')], 2, "opponent's independent fog is untouched");
});

check('a slider that reaches its destination clears its full trajectory and landing', () => {
  const chess = new Chess('7k/8/8/8/8/8/8/R6K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['a1', 'a2', 'h1']) sq(square, 0, state, 'w');
  sq('h8', 1, state, 'w');
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'a1', to: 'a5' });
  assert.equal(resolved.intercepted, false);
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'a5');
  for (const square of ['a1', 'a2', 'a3', 'a4', 'a5']) assert.equal(fogValue(state, 'w', idx(square)), 0);
  assert.equal(fogValue(state, 'w', idx('a6')), 2);
});

check('a knight landing on a hidden enemy captures it and lands there', () => {
  const chess = new Chess('7k/8/8/8/8/8/3p4/1N5K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['b1', 'a1', 'a2', 'b2', 'c1', 'c2', 'c3', 'h1']) sq(square, 0, state, 'w');
  sq('h8', 1, state, 'w');
  sq('d2', 2, state, 'w');
  assert.ok(hasMove(chess, state, 'w', 'b1', 'd2'));
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'b1', to: 'd2' });
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'd2');
  assert.equal(move.captured, 'p');
  assert.equal(move.piece, 'n');
  assert.equal(chess.get('d2')?.type, 'n');
  assert.equal(fogValue(state, 'w', idx('d2')), 0, 'the landing square clears immediately');
});

check('a double pawn step into a hidden enemy falls back to one square without capturing', () => {
  const chess = new Chess('7k/8/8/8/4p3/8/4P3/7K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['e2', 'e3', 'd2', 'f2', 'd3', 'f3', 'h1']) sq(square, 0, state, 'w');
  sq('h8', 1, state, 'w');
  sq('e4', 2, state, 'w');
  assert.ok(hasMove(chess, state, 'w', 'e2', 'e4'), 'dark destination is offered as empty');
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'e2', to: 'e4' });
  assert.equal(resolved.to, 'e3');
  assert.equal(resolved.shortenedDoubleStep, true);
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'e3');
  assert.equal(move.captured, undefined);
  assert.equal(chess.get('e3')?.type, 'p');
  assert.equal(chess.get('e4')?.color, 'b');
  assert.equal(fogValue(state, 'w', idx('e3')), 0);
});

check('a double pawn step into truly empty fog still moves two squares', () => {
  const chess = new Chess('7k/8/8/8/8/8/4P3/7K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['e2', 'e3', 'd2', 'f2', 'd3', 'f3', 'h1']) sq(square, 0, state, 'w');
  sq('h8', 1, state, 'w');
  sq('e4', 2, state, 'w');
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'e2', to: 'e4' });
  assert.equal(resolved.to, 'e4');
  assert.equal(resolved.shortenedDoubleStep, false);
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.to, 'e4');
});

check('the referee still rejects moves leaving the king in hidden check without charging fog', () => {
  // Black rook a2 checks the white king along rank 2; the rook is in white fog-2.
  const chess = new Chess('7k/8/8/8/8/8/r7/K6R w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  for (const square of ['a1', 'b1', 'b2', 'h1', 'h2', 'g1', 'g2']) sq(square, 0, state, 'w');
  const offered = getApparentMoves(chess, state, 'w');
  assert.ok(offered.some((move) => move.from === 'h1' && move.to === 'g1'));
  const before = chess.fen();
  const fogBefore = cloneFogState(state);
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'h1', to: 'g1' });
  assert.ok(resolved);
  assert.equal(applyResolvedMove(chess, state, resolved), null);
  assert.equal(chess.fen(), before);
  assert.deepEqual(state, fogBefore);
});

check('visible attacks are filtered from apparent king destinations', () => {
  const chess = new Chess('7k/8/8/8/8/8/1r6/K6R w - - 0 1');
  const state = createFogState();
  for (const side of ['w', 'b']) state[side].fill(1);
  const offered = getApparentMoves(chess, state, 'w');
  assert.ok(!offered.some((move) => move.from === 'a1' && move.to === 'b1'));
  assert.ok(!offered.some((move) => move.from === 'a1' && move.to === 'a2'));
});

check('observed fen removes dark pieces, keeps dim pieces, and never reveals hidden truth', () => {
  const chess = new Chess('7k/8/8/8/8/8/1p6/7K w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  sq('b2', 1, state, 'w');
  sq('h8', 2, state, 'w');
  sq('h1', 0, state, 'w');
  const fen = createObservedFen(chess, state, 'w');
  assert.equal(fen, '8/8/8/8/8/8/1p6/7K w - - 0 1', 'dim black pawn stays; dark black king is absent');
  assert.ok(!fen.includes('k'), 'hidden enemy king is absent when ghosting is off');
});

check('engine input gets only one guessed enemy king on a dark square when the real one is hidden', () => {
  const chess = new Chess();
  const state = createFogState();
  state.w.fill(2);
  state.w[idx('e2')] = 0;
  state.w[idx('e1')] = 0;
  // Make every black piece except the king invisible; own white pieces remain expressed through wet squares.
  for (const square of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'g2', 'h2']) sq(square, 0, state, 'w');
  const fen = createObservedFen(chess, state, 'w', { ghostEnemyKing: true });
  const parsed = new Chess(fen);
  const kings = parsed.board().flat().filter((piece) => piece?.type === 'k');
  assert.equal(kings.length, 2);
  const guessed = kings.find((piece) => piece.color === 'b');
  assert.ok(guessed);
  assert.equal(fogValue(state, 'w', idx(guessed.square)), 2, 'the guessed king is placed on an actually fogged square');
  const hiddenNonKings = parsed.board().flat().filter((piece) => piece?.color === 'b' && piece.type !== 'k');
  assert.deepEqual(hiddenNonKings, [], 'other dark enemy pieces do not leak into the engine input');
  assert.equal(fen.split(' ')[1], 'w');
  assert.equal(fen.split(' ')[2], 'KQ', 'only own castling rights are exposed');
});

check('en passant is offered and serialized only when this observer was allowed to see the double-step', () => {
  const chess = new Chess();
  for (const move of ['e2e4', 'a7a6', 'e4e5', 'd7d5']) chess.move(move);
  const state = createFogState();
  const from = idx('e5');
  const to = idx('d6');
  assert.equal(chess.fen().split(' ')[3], 'd6');
  assert.ok(getApparentMoves(chess, state, 'w', true).some((move) => move.from === 'e5' && move.to === 'd6'));
  assert.ok(!getApparentMoves(chess, state, 'w', false).some((move) => move.from === 'e5' && move.to === 'd6'));
  assert.equal(resolveFogIntent(chess, state, 'w', { from: 'e5', to: 'd6' }, false), null);
  assert.equal(createObservedFen(chess, state, 'w', { allowEnPassant: false }).split(' ')[3], '-');
  assert.equal(createObservedFen(chess, state, 'w', { allowEnPassant: true }).split(' ')[3], 'd6');
  assert.ok(from >= 0 && to >= 0);
});

check('castling uses own rights and visible-looking paths, while hidden true attacks still go to the referee', () => {
  const chess = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const state = createFogState();
  state.w.fill(2);
  state.b.fill(2);
  beginFogTurn(state, 'w', chess);
  const moves = getApparentMoves(chess, state, 'w');
  assert.ok(moves.some((move) => move.from === 'e1' && move.to === 'g1'));
  assert.ok(moves.some((move) => move.from === 'e1' && move.to === 'c1'));
  const resolved = resolveFogIntent(chess, state, 'w', { from: 'e1', to: 'g1' });
  const move = applyResolvedMove(chess, state, resolved);
  assert.equal(move.isKingsideCastle(), true);
  assert.equal(chess.get('g1')?.type, 'k');
  assert.equal(chess.get('f1')?.type, 'r');
});

check('ghost-king belief uses only visible score-sheet memory and returns five distinct dark guesses', () => {
  const chess = new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  const state = createFogState();
  state.w.fill(2);
  beginFogTurn(state, 'w', chess);
  assert.deepEqual(guessGhostKingSquares(chess, state, 'w', [], 5), ['e8']);

  const hiddenMove = [{ color: 'b', piece: 'n', to: 'f6', observed: false }];
  const guesses = guessGhostKingSquares(chess, state, 'w', hiddenMove, 5);
  assert.equal(guesses.length, 5);
  assert.equal(new Set(guesses).size, 5);
  assert.equal(guesses[0], 'e8', 'the last known square remains the strongest prior');
  assert.ok(guesses.includes('g8') && guesses.includes('c8'), 'unseen castling destinations are considered');
  for (const square of guesses) assert.equal(fogValue(state, 'w', idx(square)), 2);

  const observedKingMove = [{ color: 'b', piece: 'k', to: 'g8', observed: true }];
  const afterSeen = guessGhostKingSquares(chess, state, 'w', observedKingMove, 5);
  assert.equal(afterSeen[0], 'g8', 'a visible king move resets the remembered square');
});

check('a visible enemy king needs no ghost and a fog-off side uses ordinary legal chess moves', () => {
  const chess = new Chess();
  const state = createStartingFog(chess);
  state.w.fill(0);
  assert.deepEqual(guessGhostKingSquares(chess, state, 'w', [], 5), []);
  assert.ok(resolveClearIntent(chess, 'w', { from: 'e2', to: 'e4' }));
  assert.ok(resolveClearIntent(chess, 'w', { from: 'g1', to: 'f3' }));
  assert.equal(resolveClearIntent(chess, 'w', { from: 'e2', to: 'e5' }), null);
  assert.equal(resolveClearIntent(chess, 'b', { from: 'e7', to: 'e5' }), null, 'not black to move');
});

check('move redaction exposes own and fully visible moves, hides paths through darkness, strips check marks', () => {
  const chess = new Chess('7k/8/8/8/8/8/8/R6K w - - 0 1');
  const state = createFogState();
  for (const side of ['w', 'b']) state[side].fill(0);
  let resolved = resolveFogIntent(chess, state, 'w', { from: 'a1', to: 'a8' });
  let move = applyResolvedMove(chess, state, resolved);
  assert.equal(isMoveObservedBy(state, 'w', move), true, 'mover knows its own move');
  assert.equal(isMoveObservedBy(state, 'b', move), true, 'all squares clear for black');
  assert.equal(move.san.endsWith('+'), true);
  assert.equal(publicSan(move.san), 'Ra8', 'checking symbol is not disclosed');

  const chess2 = new Chess('7k/8/8/8/8/8/8/R6K w - - 0 1');
  const state2 = createFogState();
  for (const side of ['w', 'b']) state2[side].fill(2);
  beginFogTurn(state2, 'w', chess2);
  beginFogTurn(state2, 'b', chess2);
  // White can see its own rook; for black the white rook origin/path is dark.
  resolved = resolveFogIntent(chess2, state2, 'w', { from: 'a1', to: 'a3' });
  move = applyResolvedMove(chess2, state2, resolved);
  assert.equal(isMoveObservedBy(state2, 'b', move), false);
  assert.equal(isMoveObservedBy(state2, 'w', move), true);
});

console.log(`\n${checks} fog-chess checks passed`);
