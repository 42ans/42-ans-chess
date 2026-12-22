/**
 * War-fog rules and per-side observations.
 *
 * The authoritative board still uses chess.js. Fog only changes what a side
 * is shown, which moves it is offered, and how an offered slider trajectory is
 * resolved. Rules whose outcome must not depend on information (check,
 * checkmate, stalemate and repetition) continue to use the full position in
 * chess.js.
 */
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';

export type Side = Color;
export type PromotionRole = 'q' | 'r' | 'b' | 'n';
export type FogValue = 0 | 1 | 2;

export interface FogState {
  readonly w: number[];
  readonly b: number[];
}

export interface FogIntent {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionRole;
}

export type ApparentMove = FogIntent;

export interface ResolvedFogMove extends FogIntent {
  /** Actual squares traveled by a slider, including origin and landing. */
  readonly trajectory: readonly Square[];
  /** A slider stopped before its requested destination. */
  readonly intercepted: boolean;
  /** A pawn's requested two-square move became a one-square move. */
  readonly shortenedDoubleStep: boolean;
}

interface BoardPiece {
  readonly color: Side;
  readonly type: PieceSymbol;
}

type ObservedBoard = Array<BoardPiece | null>;

const FILES = 'abcdefgh';
const PROMOTIONS: readonly PromotionRole[] = ['q', 'r', 'b', 'n'];
const SLIDERS = new Set<PieceSymbol>(['r', 'b', 'q']);
const KNIGHT_STEPS = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
] as const;
const KING_STEPS = [
  [1, 1],
  [1, 0],
  [1, -1],
  [0, 1],
  [0, -1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;
const BISHOP_DIRS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;
const ROOK_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const QUEEN_DIRS = [...BISHOP_DIRS, ...ROOK_DIRS] as const;

export function createFogState(): FogState {
  return { w: new Array<number>(64).fill(0), b: new Array<number>(64).fill(0) };
}

export function cloneFogState(state: FogState): FogState {
  return { w: [...state.w], b: [...state.b] };
}

export function squareToIndex(square: string): number {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  if (file < 0 || file > 7 || !Number.isInteger(rank) || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}

export function indexToSquare(index: number): Square {
  return `${FILES[index % 8]}${Math.floor(index / 8) + 1}` as Square;
}

export function homeRank(side: Side): number {
  return side === 'w' ? 0 : 7;
}

/** A side's own back rank is the row affected by the conditional fog-2 cap. */
export function isOwnBaseline(side: Side, index: number): boolean {
  return Math.floor(index / 8) === homeRank(side);
}

export function fogValue(state: FogState, side: Side, index: number): FogValue {
  const value = state[side][index];
  return value >= 2 ? 2 : value === 1 ? 1 : 0;
}

export function isVisibleFor(state: FogState, side: Side, index: number): boolean {
  return fogValue(state, side, index) < 2;
}

function trueBoard(chess: Chess): ObservedBoard {
  const board = new Array<BoardPiece | null>(64).fill(null);
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell) continue;
      board[squareToIndex(cell.square)] = { color: cell.color as Side, type: cell.type };
    }
  }
  return board;
}

/**
 * Called once at the start of `side`'s turn. All occupied squares and their
 * eight neighbours clear; every other square rises by one up to two. The
 * side's own baseline cannot rise to two while at least one of that side's
 * pieces occupies it. The other side's fog is untouched.
 */
export function beginFogTurn(state: FogState, side: Side, chess: Chess): void {
  const board = trueBoard(chess);
  const clear = new Array<boolean>(64).fill(false);
  let pieceOnBaseline = false;
  for (let index = 0; index < 64; index += 1) {
    const piece = board[index];
    if (!piece || piece.color !== side) continue;
    if (isOwnBaseline(side, index)) pieceOnBaseline = true;
    const file = index % 8;
    const rank = Math.floor(index / 8);
    for (let df = -1; df <= 1; df += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        const f = file + df;
        const r = rank + dr;
        if (f < 0 || f > 7 || r < 0 || r > 7) continue;
        clear[r * 8 + f] = true;
      }
    }
  }
  for (let index = 0; index < 64; index += 1) {
    if (clear[index]) state[side][index] = 0;
    else if (isOwnBaseline(side, index) && pieceOnBaseline) state[side][index] = Math.min(1, state[side][index] + 1);
    else state[side][index] = Math.min(2, state[side][index] + 1);
  }
}

/**
 * Opening visibility for both sides. Each side knows its own first three
 * ranks; every square beyond them starts fully obscured. The opponent's map
 * is separate, so black also starts with its own three home ranks visible
 * when its first turn begins.
 */
export function createStartingFog(_chess: Chess): FogState {
  const state = createFogState();
  for (const side of ['w', 'b'] as const) {
    const home = homeRank(side);
    for (let index = 0; index < 64; index += 1) {
      const rank = Math.floor(index / 8);
      state[side][index] = Math.abs(rank - home) > 2 ? 2 : 0;
    }
  }
  return state;
}

/** The side whose private view is on screen. Hot-seat and AI-vs-AI use the side to move. */
export function observationSide(chess: Chess, sides: readonly Side[]): Side {
  if (sides.length === 1) return sides[0];
  return chess.turn() as Side;
}

function clampOwnBaseline(state: FogState, side: Side, chess: Chess): void {
  let pieceOnBaseline = false;
  const home = homeRank(side);
  for (let file = 0; file < 8; file += 1) {
    if (chess.get(indexToSquare(home * 8 + file))?.color === side) {
      pieceOnBaseline = true;
      break;
    }
  }
  if (!pieceOnBaseline) return;
  for (let file = 0; file < 8; file += 1) {
    const index = home * 8 + file;
    if (state[side][index] >= 2) state[side][index] = 1;
  }
}

function clearMoverFog(state: FogState, side: Side, resolved: ResolvedFogMove, move: Move, chess: Chess): void {
  if (SLIDERS.has(move.piece)) {
    for (const square of resolved.trajectory) {
      const index = squareToIndex(square);
      if (index >= 0) state[side][index] = 0;
    }
  }
  const landing = squareToIndex(resolved.to);
  if (landing >= 0) state[side][landing] = 0;
  // Returning a piece to the home rank restores the invariant immediately,
  // including baseline squares that had already turned fully dark while away.
  clampOwnBaseline(state, side, chess);
}

function buildObservedBoard(chess: Chess, state: FogState, viewer: Side): ObservedBoard {
  const truth = trueBoard(chess);
  return truth.map((piece, index) => (piece && isVisibleFor(state, viewer, index) ? piece : null));
}

function stepInside(file: number, rank: number): boolean {
  return file >= 0 && file <= 7 && rank >= 0 && rank <= 7;
}

/** Whether the piece on `from` attacks `target` on the supplied (visible) board. */
function pieceAttacks(board: ObservedBoard, from: number, piece: BoardPiece, target: number): boolean {
  if (from === target) return false;
  const ff = from % 8;
  const fr = Math.floor(from / 8);
  const tf = target % 8;
  const tr = Math.floor(target / 8);
  const df = tf - ff;
  const dr = tr - fr;

  if (piece.type === 'p') {
    const forward = piece.color === 'w' ? 1 : -1;
    return dr === forward && Math.abs(df) === 1;
  }
  if (piece.type === 'n') {
    return (Math.abs(df) === 1 && Math.abs(dr) === 2) || (Math.abs(df) === 2 && Math.abs(dr) === 1);
  }
  if (piece.type === 'k') return Math.max(Math.abs(df), Math.abs(dr)) === 1;

  let directions: readonly (readonly [number, number])[];
  if (piece.type === 'b') directions = BISHOP_DIRS;
  else if (piece.type === 'r') directions = ROOK_DIRS;
  else if (piece.type === 'q') directions = QUEEN_DIRS;
  else return false;

  for (const [sf, sr] of directions) {
    let f = ff + sf;
    let r = fr + sr;
    while (stepInside(f, r)) {
      const index = r * 8 + f;
      if (index === target) return true;
      if (board[index]) break;
      f += sf;
      r += sr;
    }
  }
  return false;
}

function squareAttacked(board: ObservedBoard, target: number, byColor: Side): boolean {
  for (let index = 0; index < 64; index += 1) {
    const piece = board[index];
    if (piece && piece.color === byColor && pieceAttacks(board, index, piece, target)) return true;
  }
  return false;
}

function addPawnMove(moves: ApparentMove[], from: Square, to: Square, promotionRank: number): void {
  if (Math.floor(squareToIndex(to) / 8) === promotionRank) {
    for (const promotion of PROMOTIONS) moves.push({ from, to, promotion });
  } else {
    moves.push({ from, to });
  }
}

function notation(file: number, rank: number): Square {
  return `${FILES[file]}${rank + 1}` as Square;
}

/** The board after applying one apparent move, used only for visible-attack king safety. */
function applyApparentToObserved(board: ObservedBoard, move: ApparentMove): ObservedBoard {
  const next = [...board];
  const from = squareToIndex(move.from);
  const to = squareToIndex(move.to);
  const piece = next[from];
  if (!piece) return next;
  const fromFile = from % 8;
  const fromRank = Math.floor(from / 8);
  const toFile = to % 8;

  if (piece.type === 'p' && fromFile !== toFile && !next[to]) {
    // En passant: the captured pawn is beside the destination on the origin rank.
    next[fromRank * 8 + toFile] = null;
  }
  if (piece.type === 'k' && Math.abs(toFile - fromFile) === 2) {
    const rookFrom = fromRank * 8 + (toFile > fromFile ? 7 : 0);
    const rookTo = fromRank * 8 + (toFile > fromFile ? 5 : 3);
    const rook = next[rookFrom];
    if (rook?.type === 'r' && rook.color === piece.color) {
      next[rookFrom] = null;
      next[rookTo] = rook;
    }
  }
  next[from] = null;
  next[to] = piece.type === 'p' && move.promotion ? { color: piece.color, type: move.promotion } : piece;
  return next;
}

/**
 * Moves offered from `side`'s private view. Fog-2 squares are empty. Sliding
 * rays therefore continue through darkness and stop only at a visible piece.
 * The resulting pseudo moves are filtered for attacks from visible pieces.
 */
export function getApparentMoves(
  chess: Chess,
  state: FogState,
  side: Side,
  allowEnPassant = true,
): ApparentMove[] {
  if ((chess.turn() as Side) !== side) return [];
  const board = buildObservedBoard(chess, state, side);
  const raw: ApparentMove[] = [];
  const trueFen = chess.fen().split(/\s+/);
  const castling = trueFen[2] ?? '-';
  const epSquare = allowEnPassant && trueFen[3] && trueFen[3] !== '-' ? squareToIndex(trueFen[3]) : -1;

  for (let from = 0; from < 64; from += 1) {
    const piece = board[from];
    if (!piece || piece.color !== side) continue;
    const file = from % 8;
    const rank = Math.floor(from / 8);
    const fromSquare = notation(file, rank);

    if (piece.type === 'p') {
      const forward = side === 'w' ? 1 : -1;
      const promotionRank = side === 'w' ? 7 : 0;
      const oneRank = rank + forward;
      if (stepInside(file, oneRank) && !board[oneRank * 8 + file]) {
        addPawnMove(raw, fromSquare, notation(file, oneRank), promotionRank);
        const startRank = side === 'w' ? 1 : 6;
        const twoRank = rank + forward * 2;
        if (rank === startRank && !board[twoRank * 8 + file]) {
          raw.push({ from: fromSquare, to: notation(file, twoRank) });
        }
      }
      for (const df of [-1, 1]) {
        const captureFile = file + df;
        const captureRank = rank + forward;
        if (!stepInside(captureFile, captureRank)) continue;
        const targetIndex = captureRank * 8 + captureFile;
        const targetPiece = board[targetIndex];
        if (targetPiece && targetPiece.color !== side) {
          addPawnMove(raw, fromSquare, notation(captureFile, captureRank), promotionRank);
          continue;
        }
        if (targetIndex !== epSquare || targetPiece) continue;
        const capturedPawn = board[rank * 8 + captureFile];
        if (capturedPawn?.color !== side && capturedPawn?.type === 'p') {
          raw.push({ from: fromSquare, to: notation(captureFile, captureRank) });
        }
      }
      continue;
    }

    if (piece.type === 'n') {
      for (const [df, dr] of KNIGHT_STEPS) {
        const f = file + df;
        const r = rank + dr;
        if (!stepInside(f, r)) continue;
        const occupant = board[r * 8 + f];
        if (!occupant || occupant.color !== side) raw.push({ from: fromSquare, to: notation(f, r) });
      }
      continue;
    }

    if (piece.type === 'k') {
      for (const [df, dr] of KING_STEPS) {
        const f = file + df;
        const r = rank + dr;
        if (!stepInside(f, r)) continue;
        const occupant = board[r * 8 + f];
        if (!occupant || occupant.color !== side) raw.push({ from: fromSquare, to: notation(f, r) });
      }
      const home = side === 'w' ? 0 : 7;
      if (rank === home && file === 4) {
        const kingSideRight = side === 'w' ? castling.includes('K') : castling.includes('k');
        const queenSideRight = side === 'w' ? castling.includes('Q') : castling.includes('q');
        const kingRook = board[home * 8 + 7];
        const queenRook = board[home * 8];
        if (kingSideRight && kingRook?.type === 'r' && kingRook.color === side && !board[home * 8 + 5] && !board[home * 8 + 6]) {
          raw.push({ from: fromSquare, to: notation(6, home) });
        }
        if (
          queenSideRight &&
          queenRook?.type === 'r' &&
          queenRook.color === side &&
          !board[home * 8 + 1] &&
          !board[home * 8 + 2] &&
          !board[home * 8 + 3]
        ) {
          raw.push({ from: fromSquare, to: notation(2, home) });
        }
      }
      continue;
    }

    const directions = piece.type === 'b' ? BISHOP_DIRS : piece.type === 'r' ? ROOK_DIRS : QUEEN_DIRS;
    for (const [df, dr] of directions) {
      let f = file + df;
      let r = rank + dr;
      while (stepInside(f, r)) {
        const occupant = board[r * 8 + f];
        if (occupant) {
          if (occupant.color !== side) raw.push({ from: fromSquare, to: notation(f, r) });
          break;
        }
        raw.push({ from: fromSquare, to: notation(f, r) });
        f += df;
        r += dr;
      }
    }
  }

  const enemy = side === 'w' ? 'b' : 'w';
  return raw.filter((move) => {
    const from = squareToIndex(move.from);
    const to = squareToIndex(move.to);
    const piece = board[from];
    if (!piece) return false;
    const after = applyApparentToObserved(board, move);
    const king = after.findIndex((entry) => entry?.type === 'k' && entry.color === side);
    if (king < 0) return true;
    if (piece.type === 'k' && Math.abs((to % 8) - (from % 8)) === 2) {
      const home = side === 'w' ? 0 : 7;
      const direction = to % 8 > from % 8 ? 1 : -1;
      if (squareAttacked(board, from, enemy)) return false;
      if (squareAttacked(board, home * 8 + 4 + direction, enemy)) return false;
    }
    return !squareAttacked(after, king, enemy);
  });
}

function raySquares(from: number, to: number): Square[] | null {
  const ff = from % 8;
  const fr = Math.floor(from / 8);
  const tf = to % 8;
  const tr = Math.floor(to / 8);
  const df = tf - ff;
  const dr = tr - fr;
  if (df === 0 && dr === 0) return null;
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null;
  const stepF = Math.sign(df);
  const stepR = Math.sign(dr);
  const squares: Square[] = [indexToSquare(from)];
  let f = ff;
  let r = fr;
  while (f !== tf || r !== tr) {
    f += stepF;
    r += stepR;
    squares.push(notation(f, r));
  }
  return squares;
}

function promotionFor(move: FogIntent): PromotionRole | undefined {
  return move.promotion && PROMOTIONS.includes(move.promotion) ? move.promotion : undefined;
}

/**
 * Resolve an offered intent against the true board without changing either
 * the board or the fog. Returns null if the intent is not in the side's
 * apparent move list, or if its true movement would hit friendly pieces.
 */
export function resolveFogIntent(
  chess: Chess,
  state: FogState,
  side: Side,
  intent: FogIntent,
  allowEnPassant = true,
): ResolvedFogMove | null {
  if ((chess.turn() as Side) !== side) return null;
  const offered = getApparentMoves(chess, state, side, allowEnPassant);
  const from = squareToIndex(intent.from);
  const requestedTo = squareToIndex(intent.to);
  if (from < 0 || requestedTo < 0) return null;
  if (!offered.some((move) => move.from === intent.from && move.to === intent.to)) return null;

  const piece = chess.get(intent.from);
  if (!piece || piece.color !== side) return null;
  const ff = from % 8;
  const fr = Math.floor(from / 8);
  const tf = requestedTo % 8;
  const tr = Math.floor(requestedTo / 8);
  const df = tf - ff;
  const dr = tr - fr;
  let actualTo = requestedTo;
  let trajectory: readonly Square[] = [intent.to];
  let intercepted = false;
  let shortenedDoubleStep = false;

  if (SLIDERS.has(piece.type)) {
    const squares = raySquares(from, requestedTo);
    if (!squares) return null;
    for (let index = 1; index < squares.length; index += 1) {
      const square = squares[index];
      const occupant = chess.get(square);
      if (!occupant) continue;
      if (occupant.color === side) return null;
      const stopIndex = squareToIndex(square);
      intercepted = stopIndex !== requestedTo;
      actualTo = stopIndex;
      trajectory = squares.slice(0, index + 1);
      break;
    }
    if (!intercepted) trajectory = squares;
  } else {
    const occupant = chess.get(intent.to);
    if (occupant?.color === side) return null;
    if (piece.type === 'p') {
      const forward = side === 'w' ? 1 : -1;
      if (df === 0 && dr === forward) {
        if (occupant) return null;
      } else if (df === 0 && dr === forward * 2) {
        const middle = notation(ff, fr + forward);
        if (chess.get(middle)) return null;
        if (occupant) {
          // A hidden enemy on the nominal two-square destination shortens the
          // move to one square. It is not captured.
          actualTo = squareToIndex(middle);
          shortenedDoubleStep = true;
        }
      } else if (Math.abs(df) === 1 && dr === forward) {
        if (!occupant) {
          // The only offered diagonal move onto an empty square is en passant.
          const ep = chess.fen().split(/\s+/)[3];
          if (ep !== intent.to) return null;
          const captured = chess.get(notation(tf, fr));
          if (captured?.type !== 'p' || captured.color === side) return null;
        }
      } else return null;
    }
  }

  let promotion = promotionFor(intent);
  if (piece.type === 'p') {
    const lastRank = side === 'w' ? 7 : 0;
    if (Math.floor(actualTo / 8) === lastRank) {
      if (!promotion) return null;
    } else if (promotion) return null;
  } else if (promotion) return null;

  return { from: intent.from, to: indexToSquare(actualTo), promotion, trajectory, intercepted, shortenedDoubleStep };
}

/**
 * Apply a resolved intent to the true board through chess.js, then clear only
 * the mover's fog on the actual slider path and landing square. Returns null
 * on a true illegal move (including leaving a king in hidden check).
 */
export function applyResolvedMove(chess: Chess, state: FogState, resolved: ResolvedFogMove): Move | null {
  let move: Move;
  try {
    move = chess.move({ from: resolved.from, to: resolved.to, promotion: resolved.promotion });
  } catch {
    return null;
  }
  if (!move) return null;
  clearMoverFog(state, move.color as Side, resolved, move, chess);
  return move;
}

/** Resolve a normal fully informed chess move for a side with fog disabled. */
export function resolveClearIntent(chess: Chess, side: Side, intent: FogIntent): ResolvedFogMove | null {
  if ((chess.turn() as Side) !== side) return null;
  const promotion = promotionFor(intent);
  if (intent.promotion && !promotion) return null;
  const legal = chess
    .moves({ verbose: true })
    .find(
      (move) =>
        move.from === intent.from &&
        move.to === intent.to &&
        (promotion ? move.promotion === promotion : move.promotion === undefined),
    );
  if (!legal) return null;
  const trajectory = SLIDERS.has(legal.piece)
    ? (raySquares(squareToIndex(legal.from), squareToIndex(legal.to)) ?? [legal.to])
    : [legal.to];
  return {
    from: legal.from,
    to: legal.to,
    promotion,
    trajectory,
    intercepted: false,
    shortenedDoubleStep: false,
  };
}

/**
 * Whether `viewer` could see the whole actual move while it happened. Call
 * before the next turn's fog increments. The mover always knows its own move.
 */
export function isMoveObservedBy(state: FogState, viewer: Side, move: Move): boolean {
  if (move.color === viewer) return true;
  let squares: string[];
  if (SLIDERS.has(move.piece)) {
    squares = raySquares(squareToIndex(move.from), squareToIndex(move.to)) ?? [move.from, move.to];
  } else if (move.piece === 'k' && Math.abs(squareToIndex(move.to) % 8 - (squareToIndex(move.from) % 8)) === 2) {
    const rank = Math.floor(squareToIndex(move.from) / 8);
    const kingside = squareToIndex(move.to) % 8 > squareToIndex(move.from) % 8;
    const rookFrom = rank * 8 + (kingside ? 7 : 0);
    const rookTo = rank * 8 + (kingside ? 5 : 3);
    squares = [move.from, ...raySquares(squareToIndex(move.from), squareToIndex(move.to))!.slice(1), notation(rookFrom % 8, rank), notation(rookTo % 8, rank)];
  } else {
    squares = [move.from, move.to];
  }
  return squares.every((square) => isVisibleFor(state, viewer, squareToIndex(square)));
}

/** SAN for an ongoing game: never leak whether the move gave check. */
export function publicSan(san: string): string {
  return san.replace(/[+#]+$/g, '');
}

/** The only move-history fields an AI is allowed to remember about an opponent. */
export interface FogMoveMemory {
  readonly color: Side;
  readonly piece: PieceSymbol;
  readonly to: Square;
  /** False means the observer only knows an unknown move happened. */
  readonly observed: boolean;
}

/**
 * Heuristic belief over the hidden enemy king, using only this observer's
 * score sheet. A visible enemy king needs no ghost. Otherwise begin at the
 * last king square the observer actually saw, count wholly hidden opponent
 * moves since then, and rank dark unattacked squares by king-move reach.
 * Staying put and an unseen castling destination are treated as strong priors;
 * then come ordinary one-move, two-move, ... rings. Non-king hidden moves do
 * not force the king to have moved, which is why the last known square stays
 * the first hypothesis.
 */
export function guessGhostKingSquares(
  chess: Chess,
  state: FogState,
  viewer: Side,
  history: readonly FogMoveMemory[],
  limit = 5,
): Square[] {
  const board = buildObservedBoard(chess, state, viewer);
  const enemy: Side = viewer === 'w' ? 'b' : 'w';
  if (board.some((piece) => piece?.type === 'k' && piece.color === enemy)) return [];

  const home = enemy === 'w' ? 'e1' : 'e8';
  let lastKnown: Square = home;
  let hiddenMoves = 0;
  for (const move of history) {
    if (move.color !== enemy) continue;
    if (!move.observed) {
      hiddenMoves += 1;
      continue;
    }
    if (move.piece === 'k') {
      lastKnown = move.to;
      // Once the king was seen again, only newer unobserved opponent moves can
      // have moved it away from that known square.
      hiddenMoves = 0;
    }
  }

  const lastIndex = squareToIndex(lastKnown);
  const lastFile = lastIndex % 8;
  const lastRank = Math.floor(lastIndex / 8);
  const homeRankIndex = enemy === 'w' ? 0 : 7;
  const castleTargets = new Map<number, number>();
  if (hiddenMoves >= 1 && (lastKnown === 'e1' || lastKnown === 'e8')) {
    castleTargets.set(homeRankIndex * 8 + 6, 1);
    castleTargets.set(homeRankIndex * 8 + 2, 1);
  }

  const ranked: Array<{ square: Square; tier: number; distance: number; index: number }> = [];
  for (let index = 0; index < 64; index += 1) {
    if (board[index] || isVisibleFor(state, viewer, index)) continue;
    if (squareAttacked(board, index, viewer)) continue;
    const file = index % 8;
    const rank = Math.floor(index / 8);
    const distance = Math.max(Math.abs(file - lastFile), Math.abs(rank - lastRank));
    const castle = castleTargets.get(index);
    if (castle !== undefined) {
      ranked.push({ square: indexToSquare(index), tier: 1, distance: 1, index });
    } else if (distance === 0) {
      ranked.push({ square: indexToSquare(index), tier: 0, distance: 0, index });
    } else if (distance <= hiddenMoves) {
      ranked.push({ square: indexToSquare(index), tier: 2, distance, index });
    }
  }
  ranked.sort((left, right) => left.tier - right.tier || left.distance - right.distance || left.index - right.index);
  return ranked.slice(0, Math.max(0, limit)).map((entry) => entry.square);
}

function parseObservedFenRights(chess: Chess, color: Side): string {
  const rights = chess.fen().split(/\s+/)[2] ?? '-';
  return color === 'w' ? rights.replace(/[^KQ]/g, '') : rights.replace(/[^kq]/g, '');
}

/**
 * Shape the observed position for a standard engine. Hidden pieces are absent.
 * Because Stockfish/Lc0 expect both kings, an unobserved enemy king is placed
 * on a deterministic dark, empty square as a guess. This ghost is used only in
 * the engine input; the fog rules and referee never see it.
 */
export function createObservedFen(
  chess: Chess,
  state: FogState,
  viewer: Side,
  options: { readonly ghostEnemyKing?: boolean; readonly ghostKingSquare?: Square; readonly allowEnPassant?: boolean } = {},
): string {
  const board = buildObservedBoard(chess, state, viewer);
  const enemy: Side = viewer === 'w' ? 'b' : 'w';
  if (options.ghostEnemyKing && !board.some((piece) => piece?.type === 'k' && piece.color === enemy)) {
    if (options.ghostKingSquare) {
      const chosen = squareToIndex(options.ghostKingSquare);
      if (chosen >= 0 && !board[chosen]) board[chosen] = { color: enemy, type: 'k' };
    } else {
    const ownKing = board.findIndex((piece) => piece?.type === 'k' && piece.color === viewer);
    const acceptable: number[] = [];
    const fallback: number[] = [];
    for (let index = 0; index < 64; index += 1) {
      if (board[index] || isVisibleFor(state, viewer, index)) continue;
      if (ownKing >= 0) {
        const fileGap = Math.abs((index % 8) - (ownKing % 8));
        const rankGap = Math.abs(Math.floor(index / 8) - Math.floor(ownKing / 8));
        if (Math.max(fileGap, rankGap) <= 1) continue;
      }
      fallback.push(index);
      if (!squareAttacked(board, index, viewer)) acceptable.push(index);
    }
    const ghost = acceptable[0] ?? fallback[0];
    if (ghost !== undefined) board[ghost] = { color: enemy, type: 'k' };
    }
  }

  const rows: string[] = [];
  for (let rank = 7; rank >= 0; rank -= 1) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file += 1) {
      const piece = board[rank * 8 + file];
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty) {
        row += String(empty);
        empty = 0;
      }
      const char = piece.type;
      row += piece.color === 'w' ? char.toUpperCase() : char;
    }
    if (empty) row += String(empty);
    rows.push(row);
  }

  // Only the viewer's own castling rights are private knowledge. Opponent
  // rights are omitted rather than leaking a hidden king/rook history.
  const rights = parseObservedFenRights(chess, viewer) || '-';
  let ep = '-';
  const trueEp = chess.fen().split(/\s+/)[3];
  if (options.allowEnPassant && trueEp && trueEp !== '-') {
    const epIndex = squareToIndex(trueEp);
    const capturedIndex = epIndex + (viewer === 'w' ? -8 : 8);
    if (isVisibleFor(state, viewer, epIndex) && isVisibleFor(state, viewer, capturedIndex)) ep = trueEp;
  }
  return `${rows.join('/')} ${viewer} ${rights} ${ep} 0 1`;
}
