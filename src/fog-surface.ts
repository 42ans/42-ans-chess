/**
 * Fog painted directly onto the board face.
 *
 * The board artwork lives on a canvas underneath Chessground. Each square is
 * recoloured as a whole rectangle, never as a shaped mask:
 *   0 — original Lichess brown texture;
 *   1 — the board stays brown underneath, while a grey veil sits above the
 *       pieces for that square and darkens both piece and square together;
 *   2 — the whole square is painted opaque black. Hidden pieces are already
 *       absent from the position FEN, so black has nothing to cover.
 * The surface never reads the real position, only the viewing side's fog.
 */

export type BoardOrientation = 'white' | 'black';

interface CellAnimation {
  value: number;
  target: number;
  from: number;
  startedAt: number;
  duration: number;
}

/** Supersampled face; eight cells are 128 px each and line up on integer pixels. */
const SIZE = 1024;
const CELL = SIZE / 8;
/** Darkening and brightening are quick, symmetric whole-square fades. */
const TRANSITION_MS = 180;
/** Peak opacity of the grey veil above dim squares: dark, pieces still readable. */
const DIM_VEIL_OPACITY = 0.64;
/** Fog-2 tiles are fully black, with no checker pattern or texture showing. */
const DARK_TILE = '#000000';
const FALLBACK_LIGHT = '#f0d9b5';
const FALLBACK_DARK = '#b58863';
const BOARD_ART_URL = `${import.meta.env.BASE_URL}assets/boards/brown.png`;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function makeCheckerCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      // a8 is a light square in the standard white-bottom orientation.
      context.fillStyle = (row + column) % 2 === 0 ? FALLBACK_LIGHT : FALLBACK_DARK;
      context.fillRect(column * CELL, row * CELL, CELL, CELL);
    }
  }
  return canvas;
}

export class FogSurface {
  private readonly context: CanvasRenderingContext2D;
  private readonly cells: CellAnimation[];
  private readonly fallback: HTMLCanvasElement;
  private base: HTMLCanvasElement;
  private orientation: BoardOrientation | null = null;
  private viewer: 'w' | 'b' | null = null;
  private reducedMotion: boolean;
  private frameId: number | null = null;
  private dimVeils: readonly HTMLSpanElement[] | null = null;

  constructor(canvas: HTMLCanvasElement, reducedMotion: boolean) {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas 2D is unavailable for the board surface.');
    canvas.width = SIZE;
    canvas.height = SIZE;
    this.context = context;
    this.reducedMotion = reducedMotion;
    this.fallback = makeCheckerCanvas();
    this.base = this.fallback;
    this.cells = Array.from({ length: 64 }, () => ({
      value: 0,
      target: 0,
      from: 0,
      startedAt: 0,
      duration: 0,
    }));
    this.loadBoardArt();
  }

  private loadBoardArt(): void {
    const art = new Image();
    art.decoding = 'async';
    art.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(art, 0, 0, SIZE, SIZE);
      this.base = canvas;
      if (this.frameId === null) this.paint();
    };
    art.src = BOARD_ART_URL;
  }

  /**
   * Register the per-square grey overlays. They sit above the pieces so fog-1
   * dims both piece and square together, then paint() drives their opacity in
   * step with the canvas so darkening and brightening stay in sync.
   */
  attachDimVeils(veils: readonly HTMLSpanElement[]): void {
    this.dimVeils = veils;
    this.syncDimVeils();
  }

  /**
   * Feed the current fog values indexed by chess square (a1 = 0). Colour
   * changes ease from the currently displayed shade, even when another
   * transition is in flight. A hot-seat viewer change therefore cross-fades
   * smoothly from the previous player's displayed fog to the new player's.
   * Only a board rotation snaps, so its squares never animate in the wrong
   * places. Reduced motion always snaps.
   */
  setState(values: ArrayLike<number>, orientation: BoardOrientation, viewer: 'w' | 'b'): void {
    const now = performance.now();
    const resetOrientation = this.orientation !== null && this.orientation !== orientation;
    const viewerChanged = this.viewer !== null && this.viewer !== viewer;
    this.viewer = viewer;
    this.orientation = orientation;
    let changed = resetOrientation || viewerChanged;
    for (let index = 0; index < 64; index += 1) {
      const cell = this.cells[index];
      const target = clamp01((values[index] ?? 0) / 2) * 2;
      if (resetOrientation || this.reducedMotion) {
        if (cell.value !== target || cell.target !== target) changed = true;
        cell.value = target;
        cell.target = target;
        cell.from = target;
        cell.startedAt = now;
        cell.duration = 0;
        continue;
      }
      if (cell.target === target) continue;
      cell.from = cell.value;
      cell.target = target;
      cell.startedAt = now;
      cell.duration = TRANSITION_MS;
      changed = true;
    }
    if (changed) {
      if (this.reducedMotion) this.paint();
      else this.ensureRunning();
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      for (const cell of this.cells) {
        cell.value = cell.target;
        cell.from = cell.target;
        cell.duration = 0;
      }
      this.syncDimVeils();
      if (this.frameId !== null) {
        cancelAnimationFrame(this.frameId);
        this.frameId = null;
      }
      this.paint();
    } else if (this.cells.some((cell) => cell.value !== cell.target)) {
      this.ensureRunning();
    }
  }

  private ensureRunning(): void {
    if (this.reducedMotion || this.frameId !== null) return;
    this.frameId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frameId = null;
    const active = this.advance(now);
    this.paint();
    if (active) this.frameId = requestAnimationFrame(this.tick);
  };

  /** Advances eased cell shades, returning true while any square is moving. */
  private advance(now: number): boolean {
    let active = false;
    for (const cell of this.cells) {
      if (cell.value === cell.target) continue;
      active = true;
      const progress =
        cell.duration > 0 ? clamp01((now - cell.startedAt) / cell.duration) : 1;
      const eased = progress * progress * (3 - 2 * progress);
      cell.value = cell.from + (cell.target - cell.from) * eased;
      if (progress >= 1) cell.value = cell.target;
    }
    return active;
  }

  private paint(): void {
    const context = this.context;
    const orientation = this.orientation ?? 'white';
    context.save();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    if (orientation === 'black') {
      context.translate(SIZE, SIZE);
      context.rotate(Math.PI);
    }
    context.drawImage(this.base, 0, 0);
    context.restore();

    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 8; column += 1) {
        const rank = orientation === 'white' ? 7 - row : row;
        const file = orientation === 'white' ? column : 7 - column;
        const shade = this.cells[rank * 8 + file].value;
        if (shade <= 0) continue;
        const x = column * CELL;
        const y = row * CELL;
        const darkAmount = Math.max(0, shade - 1);
        if (darkAmount > 0) {
          context.globalAlpha = darkAmount;
          context.fillStyle = DARK_TILE;
          context.fillRect(x, y, CELL, CELL);
        }
      }
    }
    context.globalAlpha = 1;
    this.syncDimVeils();
  }

  /**
   * Fog-1 is the midpoint of the numerical fade. Between 0 and 1 the grey veil
   * fades in over the intact board and pieces; between 1 and 2 it gives way
   * to opaque black. The complementary curves keep every frame continuous.
   */
  private syncDimVeils(): void {
    if (!this.dimVeils) return;
    for (let index = 0; index < 64; index += 1) {
      const shade = this.cells[index].value;
      const amount = shade <= 0 ? 0 : shade < 1 ? shade : shade < 2 ? 2 - shade : 0;
      this.dimVeils[index].style.opacity = (amount * DIM_VEIL_OPACITY).toFixed(3);
    }
  }
}
