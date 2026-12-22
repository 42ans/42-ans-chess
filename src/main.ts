import '@lichess-org/chessground/assets/chessground.base.css';
import './board.css';
import './styles.css';

import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import { endgameGlyphs } from '@lichess-org/chessground/glyph';
import type { Key } from '@lichess-org/chessground/types';
import { Chess, type Color as ChessColor, type Move, type Square } from 'chess.js';
import {
  applyResolvedMove,
  beginFogTurn,
  cloneFogState,
  createObservedFen,
  createStartingFog,
  fogValue,
  guessGhostKingSquares,
  getApparentMoves,
  indexToSquare,
  isMoveObservedBy,
  publicSan,
  resolveClearIntent,
  resolveFogIntent,
  type FogMoveMemory,
  type FogIntent,
  type FogState,
  type ResolvedFogMove,
} from './fog-chess';
import { aggregateWorldRankings } from './ai-ensemble';
import { deviceAlignedBoardWidth, squareAtClientPoint } from './board-geometry';
import { FogSurface, type BoardOrientation } from './fog-surface';
import {
  groundDisplaysFog,
  shouldAnimateObservedAiMove,
  shouldSnapGround,
} from './ground-animation';
import {
  LV999_BACKEND_UNAVAILABLE_MESSAGE,
  LV999_EXPANDING_MESSAGE,
  LV999_READY_MESSAGE,
  lv999WebLoadingMessage,
  lv999NoticeFor,
} from './lv999-notice';
import { NativeChessEngine } from './native-engine';
import {
  HotSeatPerspectiveHandoff,
  boardOrientation as orientationForSetup,
} from './perspective';
import { promotionOverlayLayout, type PromotionRole } from './promotion-ui';
import { reconcileLv999Fog, toggleFogChoice } from './setup-fog';
import { SETUP_REQUIRED_MESSAGE, canDismissSetup } from './setup-dialog';
import { StockfishEngine, isAiLevel, type AiLevel, type StockfishMoveResult } from './stockfish';
import { WebLv999Engine, webLv999FailureMessage } from './web-lv999';

type Side = ChessColor;
type TerminalKind = 'playing' | 'checkmate' | 'stalemate' | 'draw' | 'resign';
type PlayerKind = 'human' | 'ai';

interface PlayerSetup {
  kind: PlayerKind;
  level: AiLevel;
  fog: boolean;
  /** True only after the player explicitly enabled fog on a non-Lv999 AI tier. */
  fogEnabledByPlayer: boolean;
}

interface AiSearchTiming {
  requestId: number;
  startedAt: number;
  completedAt: number | null;
}

type GameSetup = Record<Side, PlayerSetup>;

interface FogMoveRecord {
  readonly move: Move;
  readonly resolved: ResolvedFogMove;
  readonly observedBy: Record<Side, boolean>;
}

const MOVE_DURATION_MS = 250;
/** Always request alternatives so an intent rejected by hidden check can fall through. */
const FOG_AI_CANDIDATES = 8;
const FOG_LOCK_MESSAGE = 'Lv999 无视战争迷雾';
const ENDGAME_GLYPHS = endgameGlyphs(4);
const DEFAULT_SETUP: GameSetup = {
  w: { kind: 'human', level: 1, fog: false, fogEnabledByPlayer: false },
  b: { kind: 'ai', level: 1, fog: false, fogEnabledByPlayer: false },
};

const HUMAN_ICON = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="8" r="3.4" />
    <path d="M5.2 19.2c.5-3.7 3.1-5.7 6.8-5.7s6.3 2 6.8 5.7c.1.6-.4 1.1-1 1.1H6.2c-.6 0-1.1-.5-1-1.1Z" />
  </svg>`;
const AI_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="6.5" y="6.5" width="11" height="11" rx="2.2" />
    <rect x="10" y="10" width="4" height="4" rx="0.8" fill="currentColor" stroke="none" />
    <path d="M9 3.5V6.5M15 3.5V6.5M9 17.5V20.5M15 17.5V20.5M3.5 9H6.5M3.5 15H6.5M17.5 9H20.5M17.5 15H20.5" />
  </svg>`;

/* ───────────────────────── DOM handles ───────────────────────── */

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const boardEl = getEl<HTMLDivElement>('board');
const playerTopEl = getEl<HTMLDivElement>('player-top');
const playerBottomEl = getEl<HTMLDivElement>('player-bottom');
const movesScrollEl = getEl<HTMLDivElement>('moves-scroll');
const moveListEl = getEl<HTMLDivElement>('move-list');
const newGameBtn = getEl<HTMLButtonElement>('new-game-btn');
const startBtn = getEl<HTMLButtonElement>('start-btn');
const undoBtn = getEl<HTMLButtonElement>('undo-btn');
const resignBtn = getEl<HTMLButtonElement>('resign-btn');
const resetBtn = getEl<HTMLButtonElement>('reset-btn');
const copyBtn = getEl<HTMLButtonElement>('copy-btn');
const aboutBtn = getEl<HTMLButtonElement>('about-btn');
const setupDialog = getEl<HTMLDialogElement>('setup-dialog');
const setupForm = getEl<HTMLFormElement>('setup-form');
const setupCloseBtn = getEl<HTMLButtonElement>('setup-close');
const whiteLevelRow = getEl<HTMLDivElement>('white-level-row');
const blackLevelRow = getEl<HTMLDivElement>('black-level-row');
const whiteLevelPicker = getEl<HTMLDivElement>('white-level-picker');
const blackLevelPicker = getEl<HTMLDivElement>('black-level-picker');
const whiteLv999Notice = getEl<HTMLParagraphElement>('white-lv999-notice');
const blackLv999Notice = getEl<HTMLParagraphElement>('black-lv999-notice');
const extraRules = {
  w: getEl<HTMLDetailsElement>('white-extra-rules'),
  b: getEl<HTMLDetailsElement>('black-extra-rules'),
} as const;
const fogSwitches = {
  w: getEl<HTMLButtonElement>('white-fog-toggle'),
  b: getEl<HTMLButtonElement>('black-fog-toggle'),
} as const;
const fogStateLabels = {
  w: getEl<HTMLSpanElement>('white-fog-state'),
  b: getEl<HTMLSpanElement>('black-fog-state'),
} as const;
const fogLockNotes = {
  w: getEl<HTMLParagraphElement>('white-fog-lock-note'),
  b: getEl<HTMLParagraphElement>('black-fog-lock-note'),
} as const;
const setupStartBtn = getEl<HTMLButtonElement>('setup-start');
const aboutDialog = getEl<HTMLDialogElement>('about-dialog');
const aboutCloseBtn = getEl<HTMLButtonElement>('about-close');
const promotionChoiceEl = getEl<HTMLDivElement>('promotion-choice');
const liveStatusEl = getEl<HTMLDivElement>('live-status');
const boardSurfaceEl = getEl<HTMLCanvasElement>('board-surface');
const fogGridEl = getEl<HTMLDivElement>('fog-grid');

/* ───────────────────────── Demo state ───────────────────────── */

const chess = new Chess();
const engine = new StockfishEngine();
const nativeEngine = new NativeChessEngine();
const webLv999Engine = new WebLv999Engine({
  onDownloadProgress: (progress) => recordWebLv999Progress(progress.percent),
});
const hotSeatPerspective = new HotSeatPerspectiveHandoff();
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const fogSurface = new FogSurface(boardSurfaceEl, reducedMotionQuery.matches);

let fog: FogState = createStartingFog(chess);
let fogHistory: FogState[] = [cloneFogState(fog)];
let moveRecords: FogMoveRecord[] = [];
let motionEnabled = !reducedMotionQuery.matches;
let draftSetup: GameSetup = cloneSetup(DEFAULT_SETUP);
let activeSetup: GameSetup | null = null;
let dialogOpen = false;
let setupReturnFocus: HTMLElement | null = null;
let aboutReturnFocus: HTMLElement | null = null;
let pendingPromotion: { from: Key; to: Key; side: Side } | null = null;
let resignedBy: Side | null = null;
let aiThinking = false;
let aiError = false;
let aiRequestId = 0;
let aiSearchTiming: AiSearchTiming | null = null;
let aiTimer: number | undefined;
let aiLastMove: { side: Side; elapsedMs: number } | null = null;
let announcementTimer: number | undefined;
let copyFeedbackTimer: number | undefined;
/** A ready runtime for Lv999; the exact native backend wins when it is deployed. */
let lv999Runtime: 'native' | 'web' | null = null;
let lv999Notice = LV999_BACKEND_UNAVAILABLE_MESSAGE;
/** Static online deployment: download the full browser engine only if Lv999 is selected. */
let lv999WebFallback = false;
let lv999WebState: 'idle' | 'loading' | 'ready' | 'unavailable' = 'idle';
let lv999WebNotice: string | null = null;
let lv999WebProgress = 0;
let lv999StatusRequestId = 0;

/* ───────────────────────── Small helpers ───────────────────────── */

function cloneSetup(setup: GameSetup): GameSetup {
  return {
    w: { ...setup.w },
    b: { ...setup.b },
  };
}

function otherSide(side: Side): Side {
  return side === 'w' ? 'b' : 'w';
}

function sideLabel(side: Side): string {
  return side === 'w' ? '白方' : '黑方';
}

function cgColor(side: Side): 'white' | 'black' {
  return side === 'w' ? 'white' : 'black';
}

function pieceUrl(file: string): string {
  return `${import.meta.env.BASE_URL}assets/pieces/cburnett/${file}.svg`;
}

function actorName(player: PlayerSetup): string {
  if (player.kind !== 'ai') return '人类';
  if (player.level === 999) return 'AI Lv999';
  return `Stockfish Lv${player.level}`;
}

function actorPhrase(side: Side, setup: GameSetup = activeSetup ?? draftSetup): string {
  const player = setup[side];
  return player.kind === 'ai' ? `${sideLabel(side)} ${actorName(player)}` : sideLabel(side);
}

/** Keep sub-second readings below one second even when rounding reaches the boundary. */
function formatElapsed(ms: number, digits: 1 | 2): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, ms) / 1000 : 0;
  const rounded = seconds.toFixed(digits);
  const oneSecond = (1).toFixed(digits);
  if (seconds > 0 && seconds < 1 && rounded === oneSecond) {
    return ((10 ** digits - 1) / 10 ** digits).toFixed(digits);
  }
  return rounded;
}

function clearAiTimerInterval(): void {
  if (aiTimer !== undefined) {
    window.clearInterval(aiTimer);
    aiTimer = undefined;
  }
}

function stopAiTimer(): void {
  clearAiTimerInterval();
  aiSearchTiming = null;
}

function aiSearchElapsedMs(search: AiSearchTiming): number {
  return Math.max(0, (search.completedAt ?? performance.now()) - search.startedAt);
}

function updateAiTimerText(): void {
  const search = aiSearchTiming;
  if (!search) return;
  const elapsed = aiSearchElapsedMs(search);
  const text = `思考中… ${formatElapsed(elapsed, 1)} 秒`;
  for (const bar of [playerTopEl, playerBottomEl]) {
    const state = bar.querySelector<HTMLElement>('.player-state.is-timing');
    if (state) state.textContent = text;
  }
}

function startAiTimer(requestId: number): void {
  stopAiTimer();
  aiSearchTiming = { requestId, startedAt: performance.now(), completedAt: null };
  aiTimer = window.setInterval(updateAiTimerText, 100);
}

function freezeAiTimer(requestId: number): void {
  const search = aiSearchTiming;
  if (!search || search.requestId !== requestId) return;
  search.completedAt = performance.now();
  clearAiTimerInterval();
  updateAiTimerText();
}

function actorWithSpace(text: string): string {
  return /[A-Za-z0-9]$/.test(text) ? `${text} ` : text;
}

function lastMovePair(viewer: Side, revealed: boolean): Key[] | undefined {
  const record = moveRecords.at(-1);
  if (!record) return undefined;
  if (revealed || record.move.color === viewer || record.observedBy[viewer]) {
    return [record.move.from as Key, record.move.to as Key];
  }
  return undefined;
}

function getDests(): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  if (!canHumanInteract()) return dests;
  const side = chess.turn() as Side;
  for (const move of intentsForSide(side)) {
    const from = move.from as Key;
    const to = move.to as Key;
    const existing = dests.get(from);
    if (!existing) dests.set(from, [to]);
    else if (!existing.includes(to)) existing.push(to);
  }
  return dests;
}

function resetFogTracking(): void {
  fog = createStartingFog(chess);
  fogHistory = [cloneFogState(fog)];
  moveRecords = [];
}

function announce(message: string): void {
  window.clearTimeout(announcementTimer);
  liveStatusEl.textContent = '';
  announcementTimer = window.setTimeout(() => {
    liveStatusEl.textContent = message;
  }, 60);
}

function terminalKind(): TerminalKind {
  if (chess.isCheckmate()) return 'checkmate';
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isDraw()) return 'draw';
  if (resignedBy) return 'resign';
  return 'playing';
}

function isOver(): boolean {
  return terminalKind() !== 'playing';
}

function kingSquare(side: Side): Key | undefined {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === side) return cell.square as Key;
    }
  }
  return undefined;
}

function boardOrientation(): BoardOrientation {
  return orientationForSetup(activeSetup);
}

/** A sole human keeps their view; AI vs AI stays on White; hot-seat follows turn. */
function viewingSide(): Side {
  return hotSeatPerspective.view(activeSetup, chess.turn() as Side);
}

/** The 800 ms hot-seat handoff has elapsed; reveal the next player's private view. */
function settleHotSeatPerspective(): void {
  if (!activeSetup || dialogOpen || isOver()) return;
  syncGround(false);
  renderAll();
}

/** Lv999 always receives the full position and therefore ignores war fog. */
function sideUsesFog(side: Side): boolean {
  const player = (activeSetup ?? draftSetup)[side];
  if (player.kind === 'ai' && player.level === 999) return false;
  return player.fog;
}

function lv999DisablesFog(side: Side): boolean {
  const player = draftSetup[side];
  return player.kind === 'ai' && player.level === 999;
}

/** The offered intents: filtered fog moves, or normal legal chess moves with fog off. */
function intentsForSide(side: Side): FogIntent[] {
  if (!sideUsesFog(side)) {
    return (chess.moves({ verbose: true }) as Move[]).map((move) => ({
      from: move.from as Square,
      to: move.to as Square,
      promotion: move.promotion as PromotionRole | undefined,
    }));
  }
  return getApparentMoves(chess, fog, side, observedEnPassant(side));
}

/** Sanitized score-sheet memories for a private viewpoint; hidden moves carry no from/to. */
function observationMemory(viewer: Side): FogMoveMemory[] {
  return moveRecords.map((record) => ({
    color: record.move.color as Side,
    piece: record.move.piece,
    to: record.move.to as Square,
    observed: record.move.color === viewer || record.observedBy[viewer],
  }));
}

/**
 * En passant exists only for one reply. Do not let the true FEN's ep field
 * disclose a double-step that this side did not actually observe.
 */
function observedEnPassant(side: Side): boolean {
  const record = moveRecords.at(-1);
  if (!record || record.move.color === side || !record.move.isBigPawn()) return false;
  return !sideUsesFog(side) || record.observedBy[side];
}

function canHumanInteract(): boolean {
  if (!activeSetup || dialogOpen || pendingPromotion || isOver() || hotSeatPerspective.switching) return false;
  return activeSetup[chess.turn() as Side].kind === 'human';
}

interface ParsedUciMove {
  from: Square;
  to: Square;
  promotion?: PromotionRole;
}

function parseUciMove(uci: string): ParsedUciMove {
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promotionChar = uci[4]?.toLowerCase();
  const promotion = promotionChar && 'qrbn'.includes(promotionChar) ? (promotionChar as PromotionRole) : undefined;
  return { from, to, promotion };
}

/* ───────────────────────── Lichess endgame glyphs ───────────────────────── */

function glyphOn(square: Key | undefined, html: string): DrawShape[] {
  if (!square) return [];
  return [{ orig: square, brush: '', customSvg: { html, center: 'orig' } }];
}

function endgameShapes(): DrawShape[] {
  const kind = terminalKind();

  if (kind === 'checkmate') {
    // The mated king belongs to the side to move.
    return glyphOn(kingSquare(chess.turn() as Side), ENDGAME_GLYPHS.mate(0));
  }
  if (kind === 'resign' && resignedBy) {
    return glyphOn(kingSquare(resignedBy), ENDGAME_GLYPHS.resign(0));
  }
  if (kind === 'stalemate') {
    return [
      ...glyphOn(kingSquare('w'), ENDGAME_GLYPHS.stalemate(0)),
      ...glyphOn(kingSquare('b'), ENDGAME_GLYPHS.stalemate(0)),
    ];
  }
  if (kind === 'draw') {
    return [
      ...glyphOn(kingSquare('w'), ENDGAME_GLYPHS.draw(0)),
      ...glyphOn(kingSquare('b'), ENDGAME_GLYPHS.draw(0)),
    ];
  }
  return [];
}

/* ───────────────────────── Chessground setup ───────────────────────── */

function boardConfig(immediate = false) {
  const side = chess.turn() as Side;
  const view = viewingSide();
  const revealed = isOver();
  const interactive = canHumanInteract();
  const viewUsesFog = sideUsesFog(view);
  return {
    // The board never receives the full position while fog is active.
    fen: revealed || !viewUsesFog ? chess.fen() : createObservedFen(chess, fog, view),
    orientation: boardOrientation(),
    turnColor: cgColor(side),
    // Only the side to move may see that its own king is in check. The
    // checker is never shown this highlight or told who is attacking.
    check: !revealed && chess.isCheck() && (!viewUsesFog || view === side),
    lastMove: revealed ? [] : (lastMovePair(view, revealed) ?? []),
    highlight: { lastMove: true, check: true },
    animation: { enabled: immediate ? false : motionEnabled, duration: MOVE_DURATION_MS },
    movable: {
      free: false,
      color: interactive ? cgColor(side) : undefined,
      dests: interactive ? getDests() : new Map<Key, Key[]>(),
      showDests: true,
    },
    drawable: { autoShapes: endgameShapes() },
  };
}

const initialConfig = boardConfig();
let groundShowsFog = groundDisplaysFog(sideUsesFog(viewingSide()), false);

// Size the frame once in whole device pixels. The canvas, fog grid and
// Chessground container all fill this exact frame; a second independent
// rounding pass is what made hover hints and pieces drift at fractional DPRs.
function fitBoardToSquareGrid(): void {
  const column = boardEl.closest<HTMLElement>('.board-column');
  const frame = boardEl.parentElement;
  if (!column || !frame) return;
  // A resize/DPR change moves every cell under a stationary pointer.
  clearPointerHover();
  const size = deviceAlignedBoardWidth(column.getBoundingClientRect().width, window.devicePixelRatio || 1);
  if (!(size > 0)) return;
  frame.style.width = `${size}px`;
  frame.style.height = `${size}px`;
  column.querySelectorAll<HTMLElement>('.player-bar').forEach((bar) => {
    bar.style.width = `${size}px`;
  });
}

fitBoardToSquareGrid();
const boardColumnEl = boardEl.closest<HTMLElement>('.board-column');
if (boardColumnEl) new ResizeObserver(fitBoardToSquareGrid).observe(boardColumnEl);
// Moving the window to a display with another scale factor changes DPR even
// when the column keeps the same CSS width, so re-snap on resize as well.
window.addEventListener('resize', fitBoardToSquareGrid, { passive: true });

const ground: Api = Chessground(boardEl, {
  ...initialConfig,
  coordinates: true,
  coordinatesOnSquares: false,
  draggable: { enabled: true, showGhost: true },
  selectable: { enabled: true },
  drawable: {
    // User-drawn arrows are intentionally off; autoShapes still render Lichess endgame glyphs.
    enabled: false,
    autoShapes: initialConfig.drawable.autoShapes,
  },
  disableContextMenu: true,
  events: { select: () => renderFogLayer() },
  movable: {
    ...initialConfig.movable,
    events: { after: onUserMove },
  },
});

boardEl.setAttribute('role', 'group');

type KeyedSquare = HTMLElement & { cgKey?: Key };

function clearPointerHover(): void {
  for (const square of boardEl.querySelectorAll<HTMLElement>('square.hover')) {
    square.classList.remove('hover');
  }
}

/**
 * Drive the destination hover tint from pointer coordinates. CSS :hover only
 * reports a DOM node; it cannot guarantee that node shares the geometry of the
 * canvas and fog layers above it. This lookup uses the rendered cg-board box
 * and the same helper Chessground uses to accept the actual move.
 */
function updatePointerHover(event: PointerEvent): void {
  const state = ground.state;
  const boardNode = state.dom.elements.board;
  let next: HTMLElement | undefined;
  if (event.pointerType !== 'touch' && state.selected) {
    const key = squareAtClientPoint(boardNode.getBoundingClientRect(), state.orientation, event.clientX, event.clientY);
    if (key) {
      const premoveDests = state.premovable.customDests?.get(state.selected) ?? state.premovable.dests;
      const kind = state.movable.dests?.get(state.selected)?.includes(key)
        ? 'move-dest'
        : premoveDests?.includes(key)
          ? 'premove-dest'
          : undefined;
      if (kind) {
        for (const square of boardNode.querySelectorAll<KeyedSquare>(`square.${kind}`)) {
          if (square.cgKey === key && square.style.display !== 'none') {
            next = square;
            break;
          }
        }
      }
    }
  }
  for (const square of boardNode.querySelectorAll<HTMLElement>('square.hover')) {
    if (square !== next) square.classList.remove('hover');
  }
  next?.classList.add('hover');
}

boardEl.addEventListener('pointermove', updatePointerHover);
boardEl.addEventListener('pointerleave', clearPointerHover);
boardEl.addEventListener('pointercancel', clearPointerHover);
window.addEventListener('blur', clearPointerHover);
window.addEventListener('scroll', clearPointerHover, { capture: true, passive: true });

function syncGround(immediate = false, observedAiMove?: { from: Key; to: Key }): void {
  const view = viewingSide();
  const revealed = activeSetup !== null && isOver();
  const nextFogged = groundDisplaysFog(sideUsesFog(view), revealed);
  const snap = shouldSnapGround(immediate, groundShowsFog, nextFogged);
  // Finish any in-flight drag/animation state before replacing the visible
  // position; otherwise an optimistic origin can linger after a fogged reply.
  // A visible AI move gets its real slide first. The snapshot below then
  // reconciles fog without creating extra diff animations: hiding one pawn
  // and revealing another is not a pawn moving between them.
  if (snap && observedAiMove) ground.move(observedAiMove.from, observedAiMove.to);
  ground.cancelMove();
  ground.set(boardConfig(snap));
  groundShowsFog = nextFogged;
  // A new position never inherits the previous selection (especially after a
  // hidden opponent reply made the old origin disappear from view).
  ground.selectSquare(null);
  if (snap) {
    ground.set({ animation: { enabled: motionEnabled, duration: MOVE_DURATION_MS } });
  }
  ground.redrawAll();
  renderFogLayer();
}

let fogCells: readonly HTMLDivElement[] | null = null;
let fogCellOrientation: 'white' | 'black' | null = null;

/**
 * The DOM grid mirrors square positions. Each cell holds a grey fog-1 veil
 * above the pieces (opacity driven by FogSurface in step with the canvas) and
 * a destination hint for hidden squares. Fog-2 is painted black directly on
 * the board surface underneath; it has no overlay here.
 */
function buildFogCells(orientation: BoardOrientation): void {
  const fragment = document.createDocumentFragment();
  const cells = new Array<HTMLDivElement>(64);
  const veils = new Array<HTMLSpanElement>(64);
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const rank = orientation === 'white' ? 7 - row : row;
      const file = orientation === 'white' ? column : 7 - column;
      const index = rank * 8 + file;
      const root = document.createElement('div');
      root.className = 'fog-cell';
      root.dataset.fog = '0';
      root.dataset.square = indexToSquare(index);
      const dim = document.createElement('span');
      dim.className = 'fog-dim';
      const dest = document.createElement('span');
      dest.className = 'fog-dest';
      root.append(dim, dest);
      fragment.appendChild(root);
      cells[index] = root;
      veils[index] = dim;
    }
  }
  fogGridEl.replaceChildren(fragment);
  fogCells = cells;
  fogCellOrientation = orientation;
  fogSurface.attachDimVeils(veils);
}

/**
 * Hand the current private view to the surface and update destination hints.
 * The surface eases both black tiles and grey veils itself; the FEN already
 * omits fog-2 pieces, so no layer carries hidden game state.
 */
function renderFogLayer(): void {
  clearPointerHover();
  const view = viewingSide();
  const orientation = boardOrientation();
  const revealed = activeSetup !== null && isOver();
  const fogVisible = revealed ? false : sideUsesFog(view);
  const selectedSquare = ground.state.selected ?? null;
  const destinations =
    !revealed && selectedSquare && canHumanInteract() ? getDests().get(selectedSquare) : undefined;
  if (!fogCells || fogCellOrientation !== orientation) buildFogCells(orientation);
  const cells = fogCells!;
  const values = new Array<number>(64);
  for (let index = 0; index < 64; index += 1) {
    values[index] = fogVisible ? fogValue(fog, view, index) : 0;
  }
  fogSurface.setState(values, orientation, view);
  for (let index = 0; index < 64; index += 1) {
    const cell = cells[index];
    const value = values[index];
    cell.dataset.fog = String(value);
    const showDest = value === 2 && Boolean(destinations?.includes(indexToSquare(index) as Key));
    cell.classList.toggle('is-dest', showDest);
  }
}

function updateBoardLabel(): void {
  const bottom = boardOrientation() === 'white' ? '白方' : '黑方';
  let label = `国际象棋棋盘，${bottom}在下。`;
  if (!activeSetup) {
    label += '对局尚未开始。';
  } else if (isOver()) {
    label += '对局已结束，战争迷雾已全部揭示。';
  } else {
    const side = chess.turn() as Side;
    if (canHumanInteract()) label += `轮到${sideLabel(side)}走棋，可点击或拖动棋子。`;
    else if (activeSetup[side].kind === 'ai') label += `轮到${sideLabel(side)} AI 走棋。`;
    else label += `轮到${sideLabel(side)}走棋。`;
    const view = viewingSide();
    if (!sideUsesFog(view)) {
      label += `${sideLabel(view)}的战争迷雾已关闭。`;
    } else {
      let hidden = 0;
      for (let index = 0; index < 64; index += 1) if (fogValue(fog, view, index) === 2) hidden += 1;
      label += `棋盘显示${sideLabel(view)}的迷雾视角，${hidden} 个格子完全遮蔽。`;
    }
  }
  boardEl.setAttribute('aria-label', label);
}

function onUserMove(orig: Key, dest: Key): void {
  if (!canHumanInteract()) {
    syncGround(true);
    return;
  }

  const side = chess.turn() as Side;
  const allowEnPassant = observedEnPassant(side);
  const offered = intentsForSide(side).filter((move) => move.from === orig && move.to === dest);
  if (!offered.length) {
    rejectFogIntent();
    return;
  }

  if (offered.some((move) => move.promotion)) {
    pendingPromotion = { from: orig, to: dest, side: chess.turn() as Side };
    ground.set({ movable: { color: undefined, dests: new Map<Key, Key[]>() } });
    openPromotion();
    updateButtons();
    return;
  }

  const resolved = sideUsesFog(side)
    ? resolveFogIntent(chess, fog, side, { from: orig as Square, to: dest as Square }, allowEnPassant)
    : resolveClearIntent(chess, side, { from: orig as Square, to: dest as Square });
  const move = resolved ? applyResolvedMove(chess, fog, resolved) : null;
  if (!resolved || !move) {
    rejectFogIntent();
    return;
  }
  afterMoveCommitted(move, resolved);
}

/** A refused intent gets no reason: hidden check must not be disclosed. */
function rejectFogIntent(): void {
  syncGround(true);
  renderAll();
  announce('此步目前无法执行。');
}

function afterMoveCommitted(move: Move, resolved: ResolvedFogMove): void {
  const mover = move.color as Side;
  const other = otherSide(mover);
  const observedBy: Record<Side, boolean> = { w: false, b: false };
  observedBy[mover] = true;
  // Evaluate the opponent's view after the mover's path clears but before the
  // next player's start-of-turn increments alter that opponent's own fog.
  observedBy[other] = !sideUsesFog(other) || isMoveObservedBy(fog, other, move);
  moveRecords.push({ move, resolved, observedBy });

  if (!isOver()) beginFogTurn(fog, chess.turn() as Side, chess);
  fogHistory.push(cloneFogState(fog));

  const moverIsAi = activeSetup?.[mover].kind === 'ai';
  if (!isOver() && !moverIsAi) {
    // In human-vs-human play this holds the mover's view; other setups ignore it.
    hotSeatPerspective.holdMover(activeSetup, mover, settleHotSeatPerspective);
  } else {
    hotSeatPerspective.cancel();
  }

  const view = viewingSide();
  const observedAiMove = shouldAnimateObservedAiMove(motionEnabled, moverIsAi, observedBy[view])
    ? { from: move.from as Key, to: move.to as Key }
    : undefined;
  syncGround(false, observedAiMove);
  renderAll();
  const summary = describeMove(move);
  if (!maybeStartAiTurn(summary)) announce(summary);
}

function describeMove(move: Move): string {
  const mover = actorWithSpace(actorPhrase(move.color as Side));
  if (chess.isCheckmate()) {
    return `${mover}走 ${move.san}，将杀，${mover}获胜。`;
  }
  if (chess.isStalemate()) return `${mover}走了一步，逼和，对局结束。`;
  if (chess.isDraw()) return `${mover}走了一步，和棋，对局结束。`;
  // Ongoing move announcements never include SAN, captures or check status.
  return `${mover}走了一步。现在轮到${sideLabel(chess.turn() as Side)}。`;
}

/* ───────────────────────── Local AI turns ───────────────────────── */

function cancelAiSearch(): void {
  aiRequestId += 1;
  aiThinking = false;
  stopAiTimer();
  engine.cancel();
  nativeEngine.cancel();
  webLv999Engine.cancel();
}

/**
 * Starts the engine if (and only if) the active game is waiting on an AI side.
 * Returns true when a search was started, so callers can append the thinking
 * status to their live-region message.
 */
function maybeStartAiTurn(prefix = ''): boolean {
  if (!activeSetup || dialogOpen || pendingPromotion || isOver() || aiError) return false;
  const side = chess.turn() as Side;
  const player = activeSetup[side];
  if (player.kind !== 'ai' || aiThinking) return false;

  aiThinking = true;
  aiError = false;
  const requestId = ++aiRequestId;
  const fens = observationFensFor(side);
  startAiTimer(requestId);
  renderAll();
  announce(`${prefix}${actorPhrase(side)} 正在思考。`);
  void runAiMove(requestId, side, player.level, fens);
  return true;
}

/**
 * Fog-on AI gets one FEN per likely hidden-king square. Only its own view and
 * score-sheet memory are consulted; the true hidden king is never read here.
 */
function observationFensFor(side: Side): string[] {
  if (!sideUsesFog(side)) return [chess.fen()];
  const allowEnPassant = observedEnPassant(side);
  const ghosts = guessGhostKingSquares(chess, fog, side, observationMemory(side), 5);
  if (!ghosts.length) {
    return [createObservedFen(chess, fog, side, { ghostEnemyKing: true, allowEnPassant })];
  }
  return ghosts.map((ghostKingSquare) =>
    createObservedFen(chess, fog, side, { ghostEnemyKing: true, ghostKingSquare, allowEnPassant }),
  );
}

function tryCommitIntent(side: Side, intent: FogIntent): { move: Move; resolved: ResolvedFogMove } | null {
  const resolved = sideUsesFog(side)
    ? resolveFogIntent(chess, fog, side, intent, observedEnPassant(side))
    : resolveClearIntent(chess, side, intent);
  if (!resolved) return null;
  const move = applyResolvedMove(chess, fog, resolved);
  return move ? { move, resolved } : null;
}

async function runAiMove(requestId: number, side: Side, level: AiLevel, fens: readonly string[]): Promise<void> {
  // Let the previous 250ms move animation finish before the reply appears.
  const presentationDelay = new Promise<void>((resolve) => {
    window.setTimeout(resolve, motionEnabled ? MOVE_DURATION_MS : 0);
  });

  try {
    let elapsedMs: number;
    let ranking: string[];
    if (level === 999) {
      const lv999Result = lv999Runtime === 'native'
        ? await nativeEngine.findBestMove(fens[0], 999, 1)
        : lv999Runtime === 'web'
          ? await webLv999Engine.findBestMove(fens[0])
          : null;
      if (requestId !== aiRequestId) return;
      if (!lv999Result) throw new Error('Lv999 returned no move.');
      elapsedMs = lv999Result.elapsedMs;
      ranking = [lv999Result.move, ...lv999Result.candidates.map((candidate) => candidate.move)];
    } else if (fens.length > 1) {
      const startedAt = performance.now();
      const worlds: StockfishMoveResult[] = [];
      for (const fen of fens) {
        if (requestId !== aiRequestId) return;
        const world = await engine.findBestMove(fen, level, FOG_AI_CANDIDATES);
        if (requestId !== aiRequestId) return;
        if (world) worlds.push(world);
      }
      if (!worlds.length) throw new Error('Local AI returned no move.');
      elapsedMs = performance.now() - startedAt;
      ranking = aggregateWorldRankings(worlds);
    } else {
      const stockfishResult = await engine.findBestMove(fens[0], level, FOG_AI_CANDIDATES);
      if (requestId !== aiRequestId) return;
      if (!stockfishResult) throw new Error('Local AI returned no move.');
      elapsedMs = stockfishResult.elapsedMs;
      ranking = [stockfishResult.move, ...stockfishResult.candidates.map((candidate) => candidate.move)];
    }
    freezeAiTimer(requestId);
    await presentationDelay;
    if (requestId !== aiRequestId) return;

    aiThinking = false;
    if (!activeSetup || dialogOpen || isOver() || chess.turn() !== side) {
      stopAiTimer();
      renderAll();
      return;
    }
    // Engines choose from the guessed/visible world. Each intent is then
    // submitted to the same referee as a human move. A refusal is silent and
    // the next ranked candidate is tried; no hidden truth is fed back.
    const attempted = new Set<string>();
    let committed: { move: Move; resolved: ResolvedFogMove } | null = null;
    for (const uci of ranking) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) || attempted.has(uci)) continue;
      attempted.add(uci);
      committed = tryCommitIntent(side, parseUciMove(uci));
      if (committed) break;
    }
    if (!committed) {
      // Observation-only fallback: only apparent destinations for this side.
      // Promotions first so a fallback never prefers an arbitrary queen underpromotion order.
      const fallback = [...intentsForSide(side)].sort(
        (left, right) => Number(Boolean(right.promotion)) - Number(Boolean(left.promotion)),
      );
      for (const intent of fallback) {
        committed = tryCommitIntent(side, intent);
        if (committed) break;
      }
    }
    if (!committed) throw new Error('No legal intent could be committed.');

    stopAiTimer();
    aiLastMove = { side, elapsedMs };
    aiError = false;
    afterMoveCommitted(committed.move, committed.resolved);
  } catch {
    if (requestId !== aiRequestId) return;
    stopAiTimer();
    aiThinking = false;
    aiError = true;
    renderAll();
    const engineName = level === 999 ? 'AI' : '本地 Stockfish';
    announce(`${engineName} 暂时无法走棋。请尝试撤销或开始新对局。`);
  }
}

/* ───────────────────────── Promotion ───────────────────────── */

function clearPromotionChoice(): void {
  promotionChoiceEl.hidden = true;
  promotionChoiceEl.replaceChildren();
  promotionChoiceEl.classList.remove('top', 'bottom');
}

function renderPromotionOptions(): void {
  if (!pendingPromotion) {
    clearPromotionChoice();
    return;
  }
  const side = pendingPromotion.side;
  const layout = promotionOverlayLayout(side, boardOrientation(), pendingPromotion.to);
  promotionChoiceEl.classList.remove('top', 'bottom');
  promotionChoiceEl.classList.add(layout.vertical);
  promotionChoiceEl.innerHTML = layout.choices.map(
    ({ role, accessibleName, leftPercent, topPercent }) => `
      <button class="promotion-square" type="button" data-role="${role}" aria-label="${accessibleName}" style="top:${topPercent}%;left:${leftPercent}%">
        <img src="${pieceUrl(`${side}${role.toUpperCase()}`)}" alt="" aria-hidden="true" draggable="false" />
      </button>`,
  ).join('');
  promotionChoiceEl.hidden = false;
}

function openPromotion(): void {
  if (!pendingPromotion) return;
  const side = pendingPromotion.side;
  renderPromotionOptions();
  announce(`${sideLabel(side)}的兵抵达 ${pendingPromotion.to}，选择升变棋子。`);
  const firstChoice = promotionChoiceEl.querySelector<HTMLButtonElement>('button');
  firstChoice?.focus({ preventScroll: true });
}

function choosePromotion(role: PromotionRole): void {
  const pending = pendingPromotion;
  if (!pending) return;
  pendingPromotion = null;
  clearPromotionChoice();
  const side = chess.turn() as Side;
  const intent = { from: pending.from as Square, to: pending.to as Square, promotion: role };
  const resolved = sideUsesFog(side)
    ? resolveFogIntent(chess, fog, side, intent, observedEnPassant(side))
    : resolveClearIntent(chess, side, intent);
  const move = resolved ? applyResolvedMove(chess, fog, resolved) : null;
  if (!resolved || !move) {
    rejectFogIntent();
    return;
  }
  afterMoveCommitted(move, resolved);
}

function cancelPromotion(): void {
  if (!pendingPromotion) return;
  pendingPromotion = null;
  clearPromotionChoice();
  syncGround(true);
  renderAll();
  announce('已取消升变，棋子回到原位。');
}

promotionChoiceEl.addEventListener('click', (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-role]');
  if (!button) {
    // Lichess cancels when the translucent board wash is clicked.
    cancelPromotion();
    return;
  }
  choosePromotion(button.dataset.role as PromotionRole);
});

promotionChoiceEl.addEventListener('contextmenu', (event) => event.preventDefault());

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !pendingPromotion) return;
  event.preventDefault();
  cancelPromotion();
});

/* ───────────────────────── Render: players, 棋谱 and actions ───────────────────────── */

function renderPlayerBar(el: HTMLElement, side: Side): void {
  const setup = activeSetup ?? draftSetup;
  const player = setup[side];
  const started = activeSetup !== null;
  const over = started && isOver();
  const active = started && !over && chess.turn() === side;
  const thinking = active && player.kind === 'ai' && aiThinking;
  const failed = active && player.kind === 'ai' && aiError;

  let state = '';
  if (failed) state = '<span class="player-state is-error">AI 无法走棋</span>';
  else if (thinking) {
    const search = aiSearchTiming?.requestId === aiRequestId ? aiSearchTiming : null;
    const elapsed = search ? aiSearchElapsedMs(search) : 0;
    state = `<span class="player-state is-timing">思考中… ${formatElapsed(elapsed, 1)} 秒</span>`;
  } else if (player.kind === 'ai' && aiLastMove?.side === side) {
    state = `<span class="player-state is-result">上步 ${formatElapsed(aiLastMove.elapsedMs, 2)} 秒</span>`;
  }

  el.innerHTML = `
    <span class="player-avatar is-${player.kind}" aria-hidden="true">${player.kind === 'ai' ? AI_ICON : HUMAN_ICON}</span>
    <span class="player-dot${active ? ' is-active' : ''}" aria-hidden="true"></span>
    <span class="player-name">${sideLabel(side)} · ${actorName(player)}</span>
    ${state}`;
}

function renderPlayers(): void {
  const orientation = boardOrientation();
  const topSide: Side = orientation === 'white' ? 'b' : 'w';
  renderPlayerBar(playerTopEl, topSide);
  renderPlayerBar(playerBottomEl, otherSide(topSide));
}

function historyIsRevealed(): boolean {
  return activeSetup !== null && isOver();
}

/**
 * A player always knows their own move. An opponent move is printed only
 * when its entire actual origin/path/destination was visible when it happened.
 * Terminal positions (including resignation) reveal the complete true score.
 */
function visibleMoveSan(move: Move, index: number, viewer: Side, revealed: boolean): string {
  if (revealed) return move.san;
  if (!sideUsesFog(viewer)) return move.san;
  const record = moveRecords[index];
  if (move.color === viewer || record?.observedBy[viewer]) return publicSan(move.san);
  return '•••';
}

function renderMoves(): void {
  const history = chess.history({ verbose: true }) as Move[];
  const lastIndex = history.length - 1;
  const viewer = viewingSide();
  const revealed = historyIsRevealed();

  if (!history.length) {
    moveListEl.innerHTML = '<div class="moves-empty">尚无着法</div>';
    return;
  }

  let markup = '';
  for (let i = 0; i < history.length; i += 2) {
    const white = history[i];
    const black = history[i + 1];
    markup += `
      <div class="move-row">
        <span class="move-index">${i / 2 + 1}.</span>
        <span class="move-ply${i === lastIndex ? ' is-latest' : ''}">${visibleMoveSan(white, i, viewer, revealed)}</span>
        ${
          black
            ? `<span class="move-ply${i + 1 === lastIndex ? ' is-latest' : ''}">${visibleMoveSan(black, i + 1, viewer, revealed)}</span>`
            : '<span class="move-ply" aria-hidden="true"></span>'
        }
      </div>`;
  }
  moveListEl.innerHTML = markup;
  window.requestAnimationFrame(() => {
    movesScrollEl.scrollTop = movesScrollEl.scrollHeight;
  });
}

function resetCopyFeedback(): void {
  window.clearTimeout(copyFeedbackTimer);
  copyBtn.textContent = '复制';
  delete copyBtn.dataset.state;
}

function canUndoNow(): boolean {
  if (!activeSetup) return false;
  if (resignedBy) return true;
  return undoSubjectSide() !== null;
}

/**
 * The human whose own last move undo should take back. Normally that is the
 * side whose turn it is: a player cannot undo for an AI or for the opponent.
 * When play has stopped without a resignation (game over or an AI failure),
 * the only human may still take back their own last move.
 * A resignation is retracted separately, before move undo is considered.
 */
function undoSubjectSide(): Side | null {
  if (!activeSetup) return null;
  const turn = chess.turn() as Side;
  if (activeSetup[turn].kind === 'human') {
    return chess.history({ verbose: true }).some((move) => move.color === turn) ? turn : null;
  }

  const stoppedWithoutResignation = isOver() || (aiError && !aiThinking);
  if (!stoppedWithoutResignation) return null;

  const humans = (['w', 'b'] as const).filter((side) => activeSetup?.[side].kind === 'human');
  if (humans.length !== 1) return null;
  const human = humans[0];
  return chess.history({ verbose: true }).some((move) => move.color === human) ? human : null;
}

/** Rewind through (and including) the human subject's most recent move. */
function undoToBeforeSubjectLastMove(): Move[] {
  const subject = undoSubjectSide();
  if (!subject) return [];
  const undone: Move[] = [];

  while (chess.history().length) {
    const move = chess.undo();
    if (!move) break;
    undone.push(move as Move);
    moveRecords.pop();
    fogHistory.pop();
    fog = cloneFogState(fogHistory.at(-1) ?? createStartingFog(chess));
    if (move.color === subject) break;
  }
  return undone;
}

function updateButtons(): void {
  const started = activeSetup !== null;
  const busy = pendingPromotion !== null || hotSeatPerspective.switching;
  const hasHumanSide = activeSetup?.w.kind === 'human' || activeSetup?.b.kind === 'human';

  resetCopyFeedback();
  startBtn.hidden = started;
  undoBtn.hidden = !started;
  resignBtn.hidden = true;
  resetBtn.hidden = true;
  copyBtn.hidden = !started;
  undoBtn.disabled = true;
  resignBtn.disabled = true;
  resetBtn.disabled = true;
  copyBtn.disabled = true;

  if (!started) return;

  const over = isOver();
  const hasHistory = chess.history().length > 0;
  undoBtn.disabled = busy || !canUndoNow();
  resignBtn.hidden = over;
  // A human may concede on their own behalf at any time. With two AI sides
  // there is nobody who can resign, so the button must never make an AI resign.
  resignBtn.disabled = busy || !hasHumanSide;
  resetBtn.hidden = !over;
  resetBtn.disabled = busy;
  copyBtn.disabled = busy || !hasHistory;
}

function renderAll(): void {
  renderMoves();
  updateButtons();
  renderPlayers();
  updateBoardLabel();
  renderFogLayer();
}

/* ───────────────────────── 对局设置 dialog ───────────────────────── */

function setCheckedRadio(name: string, value: string): void {
  const input = setupForm.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
}

function usesLv999(side: Side): boolean {
  return draftSetup[side].kind === 'ai' && draftSetup[side].level === 999;
}

function lv999BlocksStart(): boolean {
  return lv999Runtime === null && (usesLv999('w') || usesLv999('b'));
}

function lv999DisplayNotice(): string | null {
  if (lv999WebFallback) {
    if (lv999WebState === 'ready') return null;
    if (lv999WebState === 'unavailable') return lv999WebNotice ?? LV999_BACKEND_UNAVAILABLE_MESSAGE;
    return lv999WebLoadingMessage(lv999WebProgress);
  }
  return lv999Runtime === 'native' ? null : lv999Notice;
}

function recordWebLv999Progress(percent: number): void {
  if (lv999WebState !== 'loading') return;
  // The real byte percentage stops at 99 while WASM initialises and Hash is
  // allocated. Only a ready engine reaches 100%, so the copy never claims
  // completion while the start button is still disabled.
  const next = Math.min(99, Math.max(0, Math.floor(percent)));
  if (next === lv999WebProgress) return;
  lv999WebProgress = next;
  syncLv999Availability();
}

function prepareWebLv999(): void {
  if (lv999WebState === 'loading' || lv999WebState === 'ready') return;
  lv999WebState = 'loading';
  lv999WebNotice = null;
  lv999WebProgress = 0;
  syncLv999Availability();
  announce(LV999_EXPANDING_MESSAGE);
  void (async () => {
    try {
      await webLv999Engine.prepare();
      lv999WebProgress = 100;
      lv999WebState = 'ready';
      // The exact native backend wins if it became ready while the browser
      // engine was still downloading/initialising.
      if (lv999Runtime !== 'native') {
        lv999Runtime = 'web';
        lv999Notice = LV999_BACKEND_UNAVAILABLE_MESSAGE;
      }
    } catch (error) {
      lv999WebState = 'unavailable';
      lv999WebNotice = webLv999FailureMessage(error);
    }
    syncLv999Availability();
    if (lv999WebState === 'ready') {
      announce(LV999_READY_MESSAGE);
    } else if (lv999WebNotice) {
      announce(lv999WebNotice);
    }
  })();
}

/**
 * Keep the Lv999 option operable on an unsupported device so choosing it can
 * reveal the exact reason. The selection stays visible, but it can never start
 * a game until its selected Stockfish runtime is confirmed ready. On the
 * static site, choosing Lv999 lazily starts the automatic full-engine download;
 * other visitors and Lv1–Lv8 do not pay for that 95 MB transfer.
 */
function syncLv999Availability(): void {
  const wanted = usesLv999('w') || usesLv999('b');
  if (wanted && lv999Runtime === null && lv999WebFallback && lv999WebState === 'idle') {
    prepareWebLv999();
  }
  const unavailable = lv999Runtime === null;
  const noticeText = lv999DisplayNotice();
  for (const side of ['w', 'b'] as const) {
    const picker = side === 'w' ? whiteLevelPicker : blackLevelPicker;
    const notice = side === 'w' ? whiteLv999Notice : blackLv999Notice;
    const maxChoice = picker.querySelector<HTMLElement>('.level-choice-max');
    const copy = notice.querySelector<HTMLElement>('.lv999-notice-copy');
    if (copy) copy.textContent = noticeText ?? '';
    const loading = lv999WebFallback && noticeText !== null && (lv999WebState === 'loading' || lv999WebState === 'idle');
    // A changing percentage must not interrupt screen readers on every tick.
    // Loading is announced once through liveStatus; errors keep assertive alerts.
    notice.setAttribute('aria-live', loading ? 'off' : 'assertive');
    maxChoice?.classList.toggle('is-unavailable', unavailable);

    const showNotice = unavailable && noticeText !== null && usesLv999(side);
    notice.hidden = !showNotice;
    if (showNotice) picker.setAttribute('aria-describedby', notice.id);
    else picker.removeAttribute('aria-describedby');
  }
  setupStartBtn.disabled = lv999BlocksStart();
}

async function refreshLv999Availability(): Promise<void> {
  const requestId = ++lv999StatusRequestId;
  try {
    const status = await nativeEngine.getStatus();
    if (requestId !== lv999StatusRequestId) return;
    if (status.available) {
      lv999Runtime = 'native';
      lv999WebFallback = false;
      lv999Notice = LV999_BACKEND_UNAVAILABLE_MESSAGE;
    } else if (lv999Runtime !== 'web') {
      lv999Runtime = null;
      lv999WebFallback = status.webFallback === true || status.hardware?.platform === 'browser';
      lv999Notice = lv999NoticeFor(status) ?? LV999_BACKEND_UNAVAILABLE_MESSAGE;
    }
  } catch {
    if (requestId !== lv999StatusRequestId) return;
    if (lv999Runtime !== 'web') {
      lv999Runtime = null;
      lv999WebFallback = true;
      lv999Notice = LV999_BACKEND_UNAVAILABLE_MESSAGE;
    }
  }
  syncLv999Availability();
}

function syncLevelRows(): void {
  whiteLevelRow.hidden = draftSetup.w.kind !== 'ai';
  blackLevelRow.hidden = draftSetup.b.kind !== 'ai';
  syncLv999Availability();
  syncFogControls();
}

function pulseFogLock(side: Side): void {
  const note = fogLockNotes[side];
  note.hidden = false;
  note.classList.remove('is-pulsing');
  // Restart the short entrance animation without making the persistent note
  // disappear after the pulse.
  void note.offsetWidth;
  note.classList.add('is-pulsing');
  announce(FOG_LOCK_MESSAGE);
}

/**
 * A fog switch is only locked for active AI Lv999. Selecting Lv999 always
 * turns that side's fog off. Only when the player had explicitly enabled fog
 * through another AI tier does the panel open automatically and explain the
 * forced transition. Default-off fog needs no explanation; changing away
 * leaves the switch off but operable.
 */
function syncFogControls(): void {
  let forcedOff: Side | null = null;
  for (const side of ['w', 'b'] as const) {
    const locked = lv999DisablesFog(side);
    if (reconcileLv999Fog(draftSetup[side])) {
      extraRules[side].open = true;
      forcedOff = side;
    }
    const enabled = !locked && draftSetup[side].fog;
    const button = fogSwitches[side];
    button.setAttribute('aria-checked', String(enabled));
    button.setAttribute('aria-disabled', String(locked));
    fogStateLabels[side].textContent = enabled ? '开启' : '关闭';
    fogLockNotes[side].hidden = !locked;
    if (!locked) fogLockNotes[side].classList.remove('is-pulsing');
  }
  if (forcedOff) pulseFogLock(forcedOff);
}

function writeDraftToForm(): void {
  for (const side of ['w', 'b'] as const) {
    setCheckedRadio(`${side === 'w' ? 'white' : 'black'}-kind`, draftSetup[side].kind);
    setCheckedRadio(`${side === 'w' ? 'white' : 'black'}-level`, String(draftSetup[side].level));
  }
  syncLevelRows();
  renderPlayers();
}

function readDraftFromForm(): void {
  for (const side of ['w', 'b'] as const) {
    const prefix = side === 'w' ? 'white' : 'black';
    const kindInput = setupForm.querySelector<HTMLInputElement>(`input[name="${prefix}-kind"]:checked`);
    const levelInput = setupForm.querySelector<HTMLInputElement>(`input[name="${prefix}-level"]:checked`);
    const rawLevel = Number(levelInput?.value ?? '1');
    draftSetup[side] = {
      kind: kindInput?.value === 'ai' ? 'ai' : 'human',
      level: isAiLevel(rawLevel) ? rawLevel : 1,
      fog: draftSetup[side].fog,
      fogEnabledByPlayer: draftSetup[side].fogEnabledByPlayer,
    };
  }
  syncLevelRows();
  renderPlayers();
}

function openSetup(): void {
  if (pendingPromotion || aboutDialog.open) return;
  hotSeatPerspective.cancel();
  const opener = document.activeElement;
  setupReturnFocus = opener instanceof HTMLElement && opener !== document.body ? opener : null;
  if (activeSetup) draftSetup = cloneSetup(activeSetup);
  extraRules.w.open = false;
  extraRules.b.open = false;
  writeDraftToForm();
  setupCloseBtn.hidden = !canDismissSetup(activeSetup !== null);
  dialogOpen = true;
  cancelAiSearch();
  syncGround(true);
  renderAll();
  if (!setupDialog.open) setupDialog.showModal();
  const focusTarget = setupForm.querySelector<HTMLInputElement>('input[name="white-kind"]:checked');
  focusTarget?.focus();
  void refreshLv999Availability();
}

function closeSetup(): void {
  if (!setupDialog.open) return;
  // The initial setup is mandatory: there is no started game underneath it.
  // Ignore the close button, Escape and backdrop clicks until Start is used.
  if (!canDismissSetup(activeSetup !== null)) {
    announce(SETUP_REQUIRED_MESSAGE);
    return;
  }
  const returnTarget = setupReturnFocus;
  setupDialog.close();
  dialogOpen = false;
  setupReturnFocus = null;
  syncGround(true);
  renderAll();

  const summary = '已关闭对局设置，返回当前对局。';
  if (!maybeStartAiTurn(summary)) announce(summary);
  const target = returnTarget?.isConnected && !returnTarget.hidden ? returnTarget : newGameBtn;
  target.focus({ preventScroll: true });
}

function openAbout(): void {
  if (aboutDialog.open || setupDialog.open || pendingPromotion) return;
  hotSeatPerspective.cancel();
  const opener = document.activeElement;
  aboutReturnFocus = opener instanceof HTMLElement && opener !== document.body ? opener : aboutBtn;
  dialogOpen = true;
  cancelAiSearch();
  syncGround(true);
  renderAll();
  aboutDialog.showModal();
  aboutCloseBtn.focus({ preventScroll: true });
}

function closeAbout(): void {
  if (!aboutDialog.open) return;
  const returnTarget = aboutReturnFocus;
  aboutDialog.close();
  aboutReturnFocus = null;
  dialogOpen = false;
  syncGround(true);
  renderAll();
  if (activeSetup) {
    const summary = '已关闭关于，返回当前对局。';
    if (!maybeStartAiTurn(summary)) announce(summary);
  }
  const target = returnTarget?.isConnected && !returnTarget.hidden ? returnTarget : aboutBtn;
  target.focus({ preventScroll: true });
}

function startNewGame(nextSetup: GameSetup): void {
  cancelAiSearch();
  hotSeatPerspective.cancel();
  aiLastMove = null;
  pendingPromotion = null;
  clearPromotionChoice();
  resignedBy = null;
  aiError = false;

  activeSetup = cloneSetup(nextSetup);
  draftSetup = cloneSetup(nextSetup);
  dialogOpen = false;
  if (setupDialog.open) setupDialog.close();

  chess.reset();
  resetFogTracking();
  ground.setShapes([]);
  syncGround(true);
  renderAll();

  const summary = `对局开始。白方：${actorName(activeSetup.w)}；黑方：${actorName(activeSetup.b)}。白方先行。`;
  if (!maybeStartAiTurn(summary)) announce(summary);
  newGameBtn.focus({ preventScroll: true });
}

setupForm.addEventListener('change', () => {
  readDraftFromForm();
});

for (const side of ['w', 'b'] as const) {
  fogSwitches[side].addEventListener('click', () => {
    if (lv999DisablesFog(side)) {
      pulseFogLock(side);
      return;
    }
    toggleFogChoice(draftSetup[side]);
    syncFogControls();
  });
}

setupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  readDraftFromForm();
  if (lv999BlocksStart()) {
    const notice = lv999DisplayNotice();
    if (notice) announce(notice);
    return;
  }
  startNewGame(draftSetup);
});

setupCloseBtn.addEventListener('click', closeSetup);

setupDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeSetup();
});

setupDialog.addEventListener('click', (event) => {
  if (event.target === setupDialog) closeSetup();
});

aboutBtn.addEventListener('click', openAbout);
aboutCloseBtn.addEventListener('click', closeAbout);

aboutDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeAbout();
});

aboutDialog.addEventListener('click', (event) => {
  if (event.target === aboutDialog) closeAbout();
});

newGameBtn.addEventListener('click', openSetup);
startBtn.addEventListener('click', openSetup);

/* ───────────────────────── Actions ───────────────────────── */

function chooseResigningSide(): Side | null {
  if (!activeSetup) return null;
  const whiteHuman = activeSetup.w.kind === 'human';
  const blackHuman = activeSetup.b.kind === 'human';
  if (whiteHuman && !blackHuman) return 'w';
  if (blackHuman && !whiteHuman) return 'b';
  if (whiteHuman && blackHuman) return chess.turn() as Side;
  return null;
}

undoBtn.addEventListener('click', () => {
  if (pendingPromotion || hotSeatPerspective.switching || !activeSetup) return;
  cancelAiSearch();
  hotSeatPerspective.cancel();
  aiLastMove = null;

  if (resignedBy) {
    const side = resignedBy;
    resignedBy = null;
    aiError = false;
    syncGround(true);
    renderAll();
    const summary = `已撤销${actorWithSpace(actorPhrase(side, activeSetup))}的认输。现在轮到${sideLabel(chess.turn() as Side)}。`;
    if (!maybeStartAiTurn(summary)) announce(summary);
    return;
  }

  const undone = undoToBeforeSubjectLastMove();
  aiError = false;

  if (!undone.length) {
    syncGround(true);
    renderAll();
    return;
  }

  syncGround(true);
  renderAll();

  // Do not name undone moves here: a hidden opponent reply must stay hidden
  // even when the player rewinds over it.
  const summary = `已撤销 ${undone.length} 步。现在轮到${sideLabel(chess.turn() as Side)}。`;
  if (!maybeStartAiTurn(summary)) announce(summary);
});

resignBtn.addEventListener('click', () => {
  if (pendingPromotion || hotSeatPerspective.switching || isOver() || !activeSetup) return;
  const side = chooseResigningSide();
  if (!side) return;
  cancelAiSearch();
  hotSeatPerspective.cancel();
  aiError = false;
  resignedBy = side;
  syncGround(true);
  renderAll();
  const loser = actorWithSpace(actorPhrase(side, activeSetup));
  const winner = actorWithSpace(actorPhrase(otherSide(side), activeSetup));
  announce(`${loser}认输，${winner}获胜。`);
});

resetBtn.addEventListener('click', () => {
  if (pendingPromotion || !activeSetup) return;
  cancelAiSearch();
  hotSeatPerspective.cancel();
  aiLastMove = null;
  resignedBy = null;
  aiError = false;
  chess.reset();
  resetFogTracking();
  ground.setShapes([]);
  syncGround(true);
  renderAll();
  const summary = '棋盘已重置，白方先行。';
  if (!maybeStartAiTurn(summary)) announce(summary);
});

function currentScoreText(): string {
  const history = chess.history({ verbose: true }) as Move[];
  const viewer = viewingSide();
  const revealed = historyIsRevealed();
  const tokens: string[] = [];
  for (let i = 0; i < history.length; i += 2) {
    tokens.push(`${i / 2 + 1}. ${visibleMoveSan(history[i], i, viewer, revealed)}`);
    if (history[i + 1]) tokens.push(visibleMoveSan(history[i + 1], i + 1, viewer, revealed));
  }
  return tokens.join(' ');
}

async function writeClipboard(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the legacy copy path when clipboard permission is unavailable.
    }
  }

  const helper = document.createElement('textarea');
  helper.value = text;
  helper.readOnly = true;
  helper.setAttribute('aria-hidden', 'true');
  helper.style.position = 'fixed';
  helper.style.top = '0';
  helper.style.left = '0';
  helper.style.opacity = '0';
  document.body.appendChild(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } finally {
    helper.remove();
  }
  if (!copied) throw new Error('Clipboard unavailable');
}

function showCopyFeedback(): void {
  window.clearTimeout(copyFeedbackTimer);
  copyBtn.textContent = '已复制';
  copyBtn.dataset.state = 'copied';
  copyFeedbackTimer = window.setTimeout(resetCopyFeedback, 1800);
}

copyBtn.addEventListener('click', async () => {
  if (copyBtn.disabled) return;
  const text = currentScoreText();
  if (!text) return;
  try {
    await writeClipboard(text);
    showCopyFeedback();
    announce('当前棋谱已复制。');
  } catch {
    announce('复制失败，请手动选择棋谱文字。');
  }
});

reducedMotionQuery.addEventListener('change', (event) => {
  motionEnabled = !event.matches;
  fogSurface.setReducedMotion(event.matches);
  ground.set({ animation: { enabled: motionEnabled, duration: MOVE_DURATION_MS } });
});

/* ───────────────────────── Boot ───────────────────────── */

renderAll();
openSetup();
