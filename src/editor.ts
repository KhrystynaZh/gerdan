// Полотно схеми: малювання на canvas, інструменти, історія, жести миші та сенсора.
import { BACKGROUNDS } from './data';
import { beadSprite, drawStick, roundRectPath } from './beads';
import type { Axis, BeadColor, Mode, Scheme, Stick, StickDir, Tool } from './types';

const BASE = 16; // розмір намистини при 100%, CSS px
const GUTTER = 34; // місце під номери рядів
const PAD = 12;
const MAX_HISTORY = 100;
const MIN_ZOOM = 25;
const MAX_ZOOM = 400;

export interface EditorHooks {
  onChange?: () => void;
  onPick?: (colorId: number) => void;
  /** Вибір ряду чи стовпчика в режимі плетіння (залежно від напряму). */
  onLineSelect?: (index: number) => void;
  onZoom?: (zoom: number) => void;
  onToast?: (message: string) => void;
  /** Змінилося виділення, плаваючий блок або буфер обміну. */
  onSelection?: () => void;
}

/** Прямокутник клітинок (включно). */
interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

/** Скопійований фрагмент: клітинки (0 — порожньо) і палички з координатами всередині блоку. */
interface Block {
  w: number;
  h: number;
  cells: Uint16Array;
  sticks: Stick[];
}

/** Блок, що «висить» над полотном: його перетягують, а потім кладуть. */
interface Floating extends Block {
  r: number;
  c: number;
  /** Стан полотна до початку операції — для скасування (Esc). */
  snap: State;
}

/** Буфер обміну спільний для всіх схем: можна копіювати з однієї в іншу. */
let clipboard: Block | null = null;

export type Anchor = 'start' | 'center' | 'end';

export interface Run {
  id: number;
  n: number;
  /** Паличка (рахується поштучно). */
  stick?: boolean;
  /** Продовження палички, покладеної в іншому ряду / стовпчику. */
  cont?: boolean;
}

/** Стан для історії скасування. */
interface State {
  cells: Uint16Array;
  sticks: Stick[];
}

interface Point {
  x: number;
  y: number;
}
interface Stroke {
  snap: State;
  last: number;
  changed: boolean;
}
interface Pan {
  x: number;
  y: number;
  ox: number;
  oy: number;
}
interface Pinch {
  d: number;
  mx: number;
  my: number;
  z: number;
  t: number;
  moved: boolean;
}

export class Editor {
  tool: Tool = 'pencil';
  color = 1;
  mode: Mode = 'draw';
  symV = false;
  symH = false;
  showGrid = true;
  zoom = 100;
  spaceHeld = false;
  /** Напрям, у якому кладуться нові палички. */
  stickDir: StickDir = 'h';
  hist: State[] = [];
  fut: State[] = [];

  private readonly cv: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly hooks: EditorHooks;
  private scheme: Scheme | null = null;
  private cells: Uint16Array = new Uint16Array(0);
  private sticks: Stick[] = [];
  /** Для кожної клітинки — номер палички, що її займає, або -1. */
  private stickAt = new Int32Array(0);
  private byId = new Map<number, BeadColor>();
  private ox = 0;
  private oy = 0;
  private dpr = 1;
  private lastW = 0;
  private lastH = 0;
  private needFit = false;
  private pointers = new Map<number, Point>();
  private stroke: Stroke | null = null;
  private pan: Pan | null = null;
  private pinch: Pinch | null = null;
  private hover = -1;
  private raf = 0;
  private sel: Rect | null = null;
  private float: Floating | null = null;
  private selDrag: { r: number; c: number } | null = null;
  private floatDrag: { dr: number; dc: number } | null = null;
  private dashT = 0;

  constructor(canvas: HTMLCanvasElement, hooks: EditorHooks = {}) {
    this.cv = canvas;
    this.g = canvas.getContext('2d')!;
    this.hooks = hooks;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.bind();
  }

  // ---------- дані ----------
  load(scheme: Scheme, palette: BeadColor[]): void {
    this.scheme = scheme;
    this.cells = Uint16Array.from(scheme.cells);
    this.sticks = (scheme.sticks ?? []).map((t) => ({ ...t }));
    this.reindex();
    this.hist = [];
    this.fut = [];
    this.sel = null;
    this.float = null;
    this.hooks.onSelection?.();
    this.setPalette(palette);
    this.needFit = true;
    this.resize();
  }

  setPalette(palette: BeadColor[]): void {
    this.byId = new Map(palette.map((p) => [p.id, p]));
    this.draw();
  }

  private get cs(): number {
    return (BASE * this.zoom) / 100;
  }

  private get isBrick(): boolean {
    return this.scheme?.layout === 'brick';
  }

  counts(): { map: Map<number, number>; total: number } {
    const map = new Map<number, number>();
    let total = 0;
    const add = (v: number) => {
      map.set(v, (map.get(v) || 0) + 1);
      total++;
    };
    this.cells.forEach((v, i) => {
      if (v && this.stickAt[i] < 0) add(v);
    });
    // паличка — одна штука, хоч і займає кілька клітинок
    for (const t of this.sticks) {
      const v = this.cells[this.head(t)];
      if (v) add(v);
    }
    return { map, total };
  }

  /** Послідовність кольорів ряду (зліва направо) або стовпчика (згори донизу). */
  runs(axis: Axis, index: number): Run[] {
    if (!this.scheme) return [];
    const { cols, rows } = this.scheme;
    const len = axis === 'rows' ? cols : rows;
    const runs: Run[] = [];
    for (let k = 0; k < len; k++) {
      const i = axis === 'rows' ? index * cols + k : k * cols + index;
      const v = this.cells[i];
      const t = this.stickAt[i] >= 0 ? this.sticks[this.stickAt[i]] : null;
      if (t) {
        const along = (axis === 'rows') === (t.dir === 'h');
        if (along) {
          // паличка лежить уздовж ряду: показуємо один раз, на першій клітинці
          if (i === this.head(t)) runs.push({ id: v, n: 1, stick: true });
        } else {
          const first = axis === 'rows' ? index === t.r : index === t.c;
          runs.push({ id: v, n: 1, stick: true, cont: !first });
        }
        continue;
      }
      const last = runs[runs.length - 1];
      if (last && !last.stick && last.id === v) last.n++;
      else runs.push({ id: v, n: 1 });
    }
    return runs;
  }

  private get axis(): Axis {
    return this.scheme?.progress.axis ?? 'rows';
  }

  private commitToScheme(): void {
    if (!this.scheme) return;
    this.scheme.cells = Array.from(this.cells);
    this.scheme.sticks = this.sticks.length ? this.sticks.map((t) => ({ ...t })) : undefined;
    this.scheme.updatedAt = Date.now();
    this.hooks.onChange?.();
  }

  // ---------- налаштування ----------
  setTool(t: Tool): void {
    if (t !== 'select') this.dropSelection();
    this.tool = t;
    this.updateCursor();
  }

  setMode(m: Mode): void {
    if (m !== 'draw') this.dropSelection();
    this.mode = m;
    this.updateCursor();
    this.draw();
  }

  setZoom(z: number, cx?: number, cy?: number): void {
    const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
    const rect = this.cv.getBoundingClientRect();
    const px = cx ?? rect.width / 2;
    const py = cy ?? rect.height / 2;
    const k = nz / this.zoom;
    this.ox = px - (px - this.ox) * k;
    this.oy = py - (py - this.oy) * k;
    this.zoom = nz;
    this.hooks.onZoom?.(Math.round(nz));
    this.draw();
  }

  fit(): void {
    if (!this.scheme) return;
    const rect = this.cv.getBoundingClientRect();
    const { cols, rows } = this.scheme;
    const w = rect.width - GUTTER - PAD * 2 - 40;
    const h = rect.height - PAD * 2 - 90;
    const cs = Math.min(w / (cols + (this.isBrick ? 0.5 : 0)), h / rows);
    this.zoom = Math.max(MIN_ZOOM, Math.min(250, Math.floor((cs / BASE) * 100)));
    this.center();
    this.hooks.onZoom?.(this.zoom);
    this.draw();
  }

  private center(): void {
    const rect = this.cv.getBoundingClientRect();
    const { w, h } = this.contentSize();
    this.ox = Math.round((rect.width - w) / 2) + GUTTER;
    this.oy = Math.max(16, Math.round((rect.height - 70 - h) / 2));
  }

  private contentSize(): { w: number; h: number } {
    const { cols, rows } = this.scheme!;
    return { w: (cols + (this.isBrick ? 0.5 : 0)) * this.cs, h: rows * this.cs };
  }

  // ---------- історія ----------
  private state(): State {
    return { cells: this.cells.slice(), sticks: this.sticks.map((t) => ({ ...t })) };
  }

  private restore(st: State): void {
    this.cells = st.cells;
    this.sticks = st.sticks;
    this.reindex();
  }

  private snapshot(): void {
    this.hist.push(this.state());
    if (this.hist.length > MAX_HISTORY) this.hist.shift();
    this.fut = [];
  }

  undo(): boolean {
    if (this.float) {
      this.cancelFloat();
      return true;
    }
    const prev = this.hist.pop();
    if (!prev) return false;
    this.fut.push(this.state());
    this.restore(prev);
    this.commitToScheme();
    this.draw();
    return true;
  }

  redo(): boolean {
    if (this.float) return false;
    const next = this.fut.pop();
    if (!next) return false;
    this.hist.push(this.state());
    this.restore(next);
    this.commitToScheme();
    this.draw();
    return true;
  }

  // ---------- палички ----------
  private head(t: Stick): number {
    return t.r * this.scheme!.cols + t.c;
  }

  private cellsOf(t: Stick): number[] {
    const { cols } = this.scheme!;
    const out: number[] = [];
    for (let k = 0; k < t.len; k++) out.push(t.dir === 'h' ? t.r * cols + t.c + k : (t.r + k) * cols + t.c);
    return out;
  }

  private reindex(): void {
    this.stickAt = new Int32Array(this.cells.length).fill(-1);
    this.sticks.forEach((t, k) => this.cellsOf(t).forEach((i) => (this.stickAt[i] = k)));
  }

  /** Прибирає паличку разом з усіма її клітинками. */
  private removeStick(k: number): void {
    for (const i of this.cellsOf(this.sticks[k])) this.cells[i] = 0;
    this.sticks.splice(k, 1);
    this.reindex();
  }

  /** Колір палички, якщо зараз малюємо паличкою. */
  private get bugle(): BeadColor | undefined {
    const c = this.byId.get(this.color);
    return this.tool === 'pencil' && c?.shape === 'bugle' ? c : undefined;
  }

  private stickLen(c: BeadColor): number {
    return Math.max(2, Math.min(5, c.length ?? 2));
  }

  /** Кладе паличку; те, що лежало під нею, прибирається. Повертає, чи щось змінилося. */
  private placeStick(r: number, c: number, len: number, dir: StickDir, v: number): boolean {
    const { cols, rows } = this.scheme!;
    if (dir === 'h' ? len > cols : len > rows) return false;
    if (dir === 'h') c = Math.min(c, cols - len);
    else r = Math.min(r, rows - len);
    const t: Stick = { r, c, len, dir };
    const same = this.sticks.findIndex((o) => o.r === r && o.c === c && o.len === len && o.dir === dir);
    if (same >= 0 && this.cells[this.head(t)] === v) return false;
    for (const i of this.cellsOf(t)) {
      if (this.stickAt[i] >= 0) this.removeStick(this.stickAt[i]);
    }
    for (const i of this.cellsOf(t)) this.cells[i] = v;
    this.sticks.push(t);
    this.reindex();
    return true;
  }

  /** Повертає клітинки, які займе паличка, якщо покласти її в клітинку i (для підсвітки). */
  private footprint(i: number): number[] {
    const b = this.bugle;
    const { cols, rows } = this.scheme!;
    if (!b) return [i];
    const len = this.stickLen(b);
    let r = Math.floor(i / cols), c = i % cols;
    if (this.stickDir === 'h') c = Math.max(0, Math.min(c, cols - len));
    else r = Math.max(0, Math.min(r, rows - len));
    return this.cellsOf({ r, c, len: Math.min(len, this.stickDir === 'h' ? cols : rows), dir: this.stickDir });
  }

  /** Чи можна зараз класти паличку (у цеглі — лише горизонтально). */
  private canPlaceStick(): boolean {
    if (this.isBrick && this.stickDir === 'v') {
      this.hooks.onToast?.('У цегляній кладці палички кладуться лише горизонтально');
      return false;
    }
    return true;
  }

  // ---------- геометрія ----------
  private rowOffset(r: number): number {
    return this.isBrick && r % 2 ? this.cs / 2 : 0;
  }

  private cellAt(x: number, y: number): number {
    const { cols, rows } = this.scheme!;
    const cs = this.cs;
    const r = Math.floor((y - this.oy) / cs);
    if (r < 0 || r >= rows) return -1;
    const c = Math.floor((x - this.ox - this.rowOffset(r)) / cs);
    if (c < 0 || c >= cols) return -1;
    return r * cols + c;
  }

  private rowAt(y: number): number {
    const r = Math.floor((y - this.oy) / this.cs);
    return r >= 0 && r < this.scheme!.rows ? r : -1;
  }

  // ---------- редагування ----------
  private paint(i: number): boolean {
    const { cols, rows } = this.scheme!;
    const r = Math.floor(i / cols);
    const c = i % cols;
    const b = this.bugle;
    if (b) {
      // паличка: дзеркалимо весь прямокутник, а не клітинку
      const len = this.stickLen(b);
      const dir = this.stickDir;
      const r0 = dir === 'v' ? Math.min(r, rows - len) : r;
      const c0 = dir === 'h' ? Math.min(c, cols - len) : c;
      const flipC = (cc: number) => (dir === 'h' ? cols - cc - len : cols - 1 - cc);
      const flipR = (rr: number) => (dir === 'v' ? rows - rr - len : rows - 1 - rr);
      const spots: [number, number][] = [[r0, c0]];
      if (this.symV) spots.push([r0, flipC(c0)]);
      if (this.symH) spots.push([flipR(r0), c0]);
      if (this.symV && this.symH) spots.push([flipR(r0), flipC(c0)]);
      let changed = false;
      for (const [rr, cc] of spots) changed = this.placeStick(rr, cc, len, dir, this.color) || changed;
      return changed;
    }
    const v = this.tool === 'eraser' ? 0 : this.color;
    const pts: [number, number][] = [[r, c]];
    if (this.symV) pts.push([r, cols - 1 - c]);
    if (this.symH) pts.push([rows - 1 - r, c]);
    if (this.symV && this.symH) pts.push([rows - 1 - r, cols - 1 - c]);
    let changed = false;
    for (const [rr, cc] of pts) {
      const k = rr * cols + cc;
      // бісеринка чи гумка на паличці прибирає всю паличку
      if (this.stickAt[k] >= 0) {
        this.removeStick(this.stickAt[k]);
        changed = true;
      }
      if (this.cells[k] !== v) {
        this.cells[k] = v;
        changed = true;
      }
    }
    return changed;
  }

  /** Заповнює пропуски між подіями швидкого руху. */
  private paintLine(a: number, b: number): boolean {
    const { cols } = this.scheme!;
    const r0 = Math.floor(a / cols), c0 = a % cols;
    const r1 = Math.floor(b / cols), c1 = b % cols;
    const n = Math.max(Math.abs(r1 - r0), Math.abs(c1 - c0));
    let changed = false;
    for (let t = 1; t <= n; t++) {
      const r = Math.round(r0 + ((r1 - r0) * t) / n);
      const c = Math.round(c0 + ((c1 - c0) * t) / n);
      const k = r * cols + c;
      // паличками ведемо «ланцюжком»: нова кладеться лише туди, де ще немає палички цього кольору
      if (this.bugle && this.stickAt[k] >= 0 && this.cells[k] === this.color) continue;
      changed = this.paint(k) || changed;
    }
    return changed;
  }

  private flood(i: number): void {
    const { cols, rows } = this.scheme!;
    if (this.byId.get(this.color)?.shape === 'bugle') {
      this.hooks.onToast?.('Паличками заливати не можна — кладіть їх пензлем');
      return;
    }
    if (this.stickAt[i] >= 0) {
      this.hooks.onToast?.('Заливка не змінює палички');
      return;
    }
    const from = this.cells[i];
    const to = this.color;
    if (from === to) return;
    this.snapshot();
    const stack = [i];
    while (stack.length) {
      const k = stack.pop()!;
      if (this.cells[k] !== from || this.stickAt[k] >= 0) continue;
      this.cells[k] = to;
      const r = Math.floor(k / cols);
      const c = k % cols;
      if (c > 0) stack.push(k - 1);
      if (c < cols - 1) stack.push(k + 1);
      if (r > 0) stack.push(k - cols);
      if (r < rows - 1) stack.push(k + cols);
    }
    this.commitToScheme();
    this.draw();
  }

  /**
   * Новий розмір полотна. anchorX / anchorY — край, до якого «прив'язано» візерунок:
   * ряди й стовпчики додаються або обрізаються з протилежного боку (або порівну з обох для center).
   * Історію скасування буде очищено, бо знімки мають старий розмір.
   */
  resizeGrid(newCols: number, newRows: number, anchorX: Anchor, anchorY: Anchor): void {
    const sc = this.scheme;
    if (!sc) return;
    const { cols, rows } = sc;
    const shift = (oldN: number, newN: number, a: Anchor) => (a === 'start' ? 0 : a === 'end' ? newN - oldN : Math.floor((newN - oldN) / 2));
    const dx = shift(cols, newCols, anchorX);
    const dy = shift(rows, newRows, anchorY);
    const next = new Uint16Array(newCols * newRows);
    for (let r = 0; r < rows; r++) {
      const nr = r + dy;
      if (nr < 0 || nr >= newRows) continue;
      for (let c = 0; c < cols; c++) {
        const nc = c + dx;
        if (nc < 0 || nc >= newCols) continue;
        next[nr * newCols + nc] = this.cells[r * cols + c];
      }
    }
    // палички зсуваються разом із візерунком; обрізані краєм — прибираються повністю
    const kept: Stick[] = [];
    for (const t of this.sticks) {
      const n: Stick = { ...t, r: t.r + dy, c: t.c + dx };
      const endR = n.dir === 'v' ? n.r + n.len - 1 : n.r;
      const endC = n.dir === 'h' ? n.c + n.len - 1 : n.c;
      if (n.r >= 0 && n.c >= 0 && endR < newRows && endC < newCols) kept.push(n);
      else {
        for (let k = 0; k < n.len; k++) {
          const rr = n.dir === 'v' ? n.r + k : n.r;
          const cc = n.dir === 'h' ? n.c + k : n.c;
          if (rr >= 0 && rr < newRows && cc >= 0 && cc < newCols) next[rr * newCols + cc] = 0;
        }
      }
    }
    sc.cols = newCols;
    sc.rows = newRows;
    // прогрес плетіння зсуваємо разом із візерунком
    const p = sc.progress;
    const keep = (list: number[] | undefined, d: number, n: number) => (list ?? []).map((i) => i + d).filter((i) => i >= 0 && i < n);
    p.done = keep(p.done, dy, newRows);
    p.doneCols = keep(p.doneCols, dx, newCols);
    p.row = Math.max(0, Math.min(newRows - 1, p.row + dy));
    p.col = Math.max(0, Math.min(newCols - 1, (p.col ?? 0) + dx));
    this.cells = next;
    this.sticks = kept;
    this.reindex();
    this.hist = [];
    this.fut = [];
    this.commitToScheme();
    this.fit();
  }

  clearAll(): void {
    this.snapshot();
    this.cells.fill(0);
    this.sticks = [];
    this.reindex();
    this.commitToScheme();
    this.draw();
  }

  // ---------- виділення, копіювання, вставка ----------
  get hasSelection(): boolean {
    return !!(this.sel || this.float);
  }
  get isFloating(): boolean {
    return !!this.float;
  }
  get hasClipboard(): boolean {
    return !!clipboard;
  }

  /** Клітинка під точкою без обмеження межами схеми (для виділення й перетягування). */
  private rcAt(x: number, y: number): { r: number; c: number } {
    const cs = this.cs;
    const r = Math.floor((y - this.oy) / cs);
    const c = Math.floor((x - this.ox - this.rowOffset(((r % 2) + 2) % 2)) / cs);
    return { r, c };
  }

  private clampRC(p: { r: number; c: number }): { r: number; c: number } {
    const { cols, rows } = this.scheme!;
    return { r: Math.max(0, Math.min(rows - 1, p.r)), c: Math.max(0, Math.min(cols - 1, p.c)) };
  }

  private inRect(rc: { r: number; c: number }, q: Rect): boolean {
    return rc.r >= q.r0 && rc.r <= q.r1 && rc.c >= q.c0 && rc.c <= q.c1;
  }

  private floatRect(): Rect | null {
    const f = this.float;
    return f ? { r0: f.r, c0: f.c, r1: f.r + f.h - 1, c1: f.c + f.w - 1 } : null;
  }

  private stickEnd(t: Stick): { r: number; c: number } {
    return { r: t.dir === 'v' ? t.r + t.len - 1 : t.r, c: t.dir === 'h' ? t.c + t.len - 1 : t.c };
  }

  /** Вирізає з полотна (або лише копіює) вміст прямокутника. */
  private extract(q: Rect, cut: boolean): Block {
    const { cols } = this.scheme!;
    const w = q.c1 - q.c0 + 1;
    const h = q.r1 - q.r0 + 1;
    const cells = new Uint16Array(w * h);
    const sticks: Stick[] = [];
    const inside = new Set<number>();
    this.sticks.forEach((t, k) => {
      const e = this.stickEnd(t);
      if (this.inRect(t, q) && this.inRect(e, q)) {
        inside.add(k);
        sticks.push({ ...t, r: t.r - q.r0, c: t.c - q.c0 });
      }
    });
    for (let r = q.r0; r <= q.r1; r++) {
      for (let c = q.c0; c <= q.c1; c++) {
        const i = r * cols + c;
        const k = this.stickAt[i];
        // паличка, що виходить за межі виділення, не копіюється
        if (k >= 0 && !inside.has(k)) continue;
        cells[(r - q.r0) * w + (c - q.c0)] = this.cells[i];
        if (cut) this.cells[i] = 0;
      }
    }
    if (cut) {
      this.sticks = this.sticks.filter((_, k) => !inside.has(k));
      this.reindex();
    }
    return { w, h, cells, sticks };
  }

  /** Піднімає виділене в плаваючий блок (перенесення або копія на місці). */
  private lift(cut: boolean): boolean {
    if (this.float) return true;
    const q = this.sel;
    if (!q) return false;
    const snap = this.state();
    const b = this.extract(q, cut);
    this.float = { ...b, r: q.r0, c: q.c0, snap };
    this.sel = null;
    return true;
  }

  /** Кладе плаваючий блок на полотно; порожні клітинки блоку нічого не затирають. */
  commitFloat(): void {
    const f = this.float;
    if (!f || !this.scheme) return;
    const { cols, rows } = this.scheme;
    this.float = null;
    const stickCells = new Set<number>();
    for (const t of f.sticks) {
      for (let k = 0; k < t.len; k++) stickCells.add((t.dir === 'v' ? t.r + k : t.r) * f.w + (t.dir === 'h' ? t.c + k : t.c));
    }
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const v = f.cells[y * f.w + x];
        if (!v || stickCells.has(y * f.w + x)) continue;
        const r = f.r + y;
        const c = f.c + x;
        if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
        const i = r * cols + c;
        if (this.stickAt[i] >= 0) this.removeStick(this.stickAt[i]);
        this.cells[i] = v;
      }
    }
    for (const t of f.sticks) {
      const v = f.cells[t.r * f.w + t.c];
      const r = f.r + t.r;
      const c = f.c + t.c;
      const e = this.stickEnd({ ...t, r, c });
      if (v && r >= 0 && c >= 0 && e.r < rows && e.c < cols) this.placeStick(r, c, t.len, t.dir, v);
    }
    // вкладене лишається виділеним — його можна одразу посунути ще раз
    const r0 = Math.max(0, f.r);
    const c0 = Math.max(0, f.c);
    const r1 = Math.min(rows - 1, f.r + f.h - 1);
    const c1 = Math.min(cols - 1, f.c + f.w - 1);
    this.sel = r0 <= r1 && c0 <= c1 ? { r0, c0, r1, c1 } : null;
    this.hist.push(f.snap);
    if (this.hist.length > MAX_HISTORY) this.hist.shift();
    this.fut = [];
    this.commitToScheme();
    this.hooks.onSelection?.();
    this.draw();
  }

  /** Скасовує вставку чи перенесення — полотно повертається до стану перед ними. */
  cancelFloat(): void {
    if (!this.float) return;
    this.restore(this.float.snap);
    this.float = null;
    this.hooks.onSelection?.();
    this.draw();
  }

  /** Кладе блок, якщо він висить, і знімає виділення. */
  dropSelection(): void {
    if (this.float) this.commitFloat();
    if (this.sel) {
      this.sel = null;
      this.hooks.onSelection?.();
      this.draw();
    }
  }

  selectAll(): void {
    if (!this.scheme) return;
    if (this.float) this.commitFloat();
    this.sel = { r0: 0, c0: 0, r1: this.scheme.rows - 1, c1: this.scheme.cols - 1 };
    this.hooks.onSelection?.();
    this.draw();
  }

  copy(): boolean {
    const f = this.float;
    if (f) clipboard = { w: f.w, h: f.h, cells: f.cells.slice(), sticks: f.sticks.map((t) => ({ ...t })) };
    else if (this.sel) clipboard = this.extract(this.sel, false);
    else return false;
    this.hooks.onSelection?.();
    return true;
  }

  cut(): boolean {
    if (!this.copy()) return false;
    this.deleteSelection();
    return true;
  }

  /** Очищає виділене (або викидає плаваючий блок). */
  deleteSelection(): boolean {
    if (this.float) {
      // блок уже вирізано з полотна — фіксуємо полотно без нього
      const f = this.float;
      this.float = null;
      this.hist.push(f.snap);
      this.fut = [];
      this.commitToScheme();
    } else if (this.sel) {
      const q = this.sel;
      this.snapshot();
      const { cols } = this.scheme!;
      // палички, які хоч частково потрапили у виділення, прибираються повністю
      for (let k = this.sticks.length - 1; k >= 0; k--) {
        if (this.cellsOf(this.sticks[k]).some((i) => this.inRect({ r: Math.floor(i / cols), c: i % cols }, q))) this.removeStick(k);
      }
      for (let r = q.r0; r <= q.r1; r++) for (let c = q.c0; c <= q.c1; c++) this.cells[r * cols + c] = 0;
      this.commitToScheme();
    } else return false;
    this.sel = null;
    this.hooks.onSelection?.();
    this.draw();
    return true;
  }

  /** Вставляє скопійоване: блок з'являється у виділенні або в лівому верхньому куті видимої частини. */
  paste(): boolean {
    if (!clipboard || !this.scheme) return false;
    if (this.float) this.commitFloat();
    const { cols, rows } = this.scheme;
    const at = this.sel ? { r: this.sel.r0, c: this.sel.c0 } : this.clampRC({ r: Math.ceil(-this.oy / this.cs), c: Math.ceil(-this.ox / this.cs) });
    const r = Math.max(0, Math.min(at.r, rows - clipboard.h));
    const c = Math.max(0, Math.min(at.c, cols - clipboard.w));
    this.float = {
      w: clipboard.w, h: clipboard.h, cells: clipboard.cells.slice(), sticks: clipboard.sticks.map((t) => ({ ...t })),
      r, c, snap: this.state(),
    };
    this.sel = null;
    this.hooks.onSelection?.();
    this.draw();
    return true;
  }

  /** Віддзеркалює виділене: зліва направо (x) або згори донизу (y). */
  flip(axis: 'x' | 'y'): boolean {
    if (!this.float && !this.lift(true)) return false;
    const f = this.float!;
    const out = new Uint16Array(f.w * f.h);
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const nx = axis === 'x' ? f.w - 1 - x : x;
        const ny = axis === 'y' ? f.h - 1 - y : y;
        out[ny * f.w + nx] = f.cells[y * f.w + x];
      }
    }
    f.cells = out;
    f.sticks = f.sticks.map((t) => {
      if (axis === 'x') return { ...t, c: t.dir === 'h' ? f.w - t.c - t.len : f.w - 1 - t.c };
      return { ...t, r: t.dir === 'v' ? f.h - t.r - t.len : f.h - 1 - t.r };
    });
    this.hooks.onSelection?.();
    this.draw();
    return true;
  }

  /** Ділянка для заміни кольору: виділення, а без нього — уся схема. */
  private area(): Rect {
    if (this.float) this.commitFloat();
    const { cols, rows } = this.scheme!;
    return this.sel ?? { r0: 0, c0: 0, r1: rows - 1, c1: cols - 1 };
  }

  /** Які кольори є в ділянці: бісеринки рахуються поштучно, палички — повністю всередині ділянки. */
  colorsInArea(): { id: number; n: number; bugle: boolean; len?: number }[] {
    if (!this.scheme) return [];
    const q = this.area();
    const { cols } = this.scheme;
    const map = new Map<string, { id: number; n: number; bugle: boolean; len?: number }>();
    const add = (id: number, bugle: boolean, len?: number) => {
      const key = `${id}|${bugle ? len : ''}`;
      const e = map.get(key) ?? { id, n: 0, bugle, len };
      e.n++;
      map.set(key, e);
    };
    for (let r = q.r0; r <= q.r1; r++) {
      for (let c = q.c0; c <= q.c1; c++) {
        const i = r * cols + c;
        if (this.cells[i] && this.stickAt[i] < 0) add(this.cells[i], false);
      }
    }
    for (const t of this.sticks) {
      if (this.inRect(t, q) && this.inRect(this.stickEnd(t), q)) add(this.cells[this.head(t)], true, t.len);
    }
    return [...map.values()].sort((a, b) => b.n - a.n);
  }

  /**
   * Замінює колір from на to у виділеній ділянці (або в усій схемі).
   * Бісеринки міняються лише на бісеринки, палички — на палички тієї самої довжини.
   */
  replaceColor(from: number, to: number): number {
    if (!this.scheme || from === to) return 0;
    const target = this.byId.get(to);
    if (!target) return 0;
    const q = this.area();
    const { cols } = this.scheme;
    const before = this.state();
    let n = 0;
    if (target.shape === 'bugle') {
      const len = Math.max(2, Math.min(5, target.length ?? 2));
      for (const t of this.sticks) {
        if (t.len !== len || this.cells[this.head(t)] !== from) continue;
        if (!this.inRect(t, q) || !this.inRect(this.stickEnd(t), q)) continue;
        for (const i of this.cellsOf(t)) this.cells[i] = to;
        n++;
      }
    } else {
      for (let r = q.r0; r <= q.r1; r++) {
        for (let c = q.c0; c <= q.c1; c++) {
          const i = r * cols + c;
          if (this.cells[i] === from && this.stickAt[i] < 0) {
            this.cells[i] = to;
            n++;
          }
        }
      }
    }
    if (n) {
      this.hist.push(before);
      if (this.hist.length > MAX_HISTORY) this.hist.shift();
      this.fut = [];
      this.commitToScheme();
      this.draw();
    }
    return n;
  }

  private selectDown(p: Point, e: PointerEvent): void {
    const rc = this.rcAt(p.x, p.y);
    const fr = this.floatRect();
    if (fr) {
      if (this.inRect(rc, fr)) {
        this.floatDrag = { dr: rc.r - this.float!.r, dc: rc.c - this.float!.c };
        return;
      }
      this.commitFloat();
      return;
    }
    if (this.sel && this.inRect(rc, this.sel)) {
      // тягнемо виділене: переносимо, а з Alt (або Ctrl) — копіюємо
      this.lift(!(e.altKey || e.ctrlKey || e.metaKey));
      this.floatDrag = { dr: rc.r - this.float!.r, dc: rc.c - this.float!.c };
      this.hooks.onSelection?.();
      this.draw();
      return;
    }
    const s = this.clampRC(rc);
    this.selDrag = s;
    this.sel = { r0: s.r, c0: s.c, r1: s.r, c1: s.c };
    this.hooks.onSelection?.();
    this.draw();
  }

  private selectMove(p: Point): boolean {
    if (this.selDrag) {
      const a = this.selDrag;
      const b = this.clampRC(this.rcAt(p.x, p.y));
      const q = { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) };
      const old = this.sel;
      if (!old || old.r0 !== q.r0 || old.c0 !== q.c0 || old.r1 !== q.r1 || old.c1 !== q.c1) {
        this.sel = q;
        this.draw();
      }
      return true;
    }
    if (this.floatDrag && this.float) {
      const { cols, rows } = this.scheme!;
      const rc = this.rcAt(p.x, p.y);
      const f = this.float;
      // блок лишається в межах полотна, щоб нічого не обрізалося (більший за полотно — вирівнюється по краю)
      const fit = (v: number, size: number, n: number) => Math.max(Math.min(0, n - size), Math.min(Math.max(0, n - size), v));
      const r = fit(rc.r - this.floatDrag.dr, f.h, rows);
      const c = fit(rc.c - this.floatDrag.dc, f.w, cols);
      if (r !== f.r || c !== f.c) {
        f.r = r;
        f.c = c;
        this.draw();
      }
      return true;
    }
    return false;
  }

  private selectUp(): boolean {
    if (!this.selDrag && !this.floatDrag) return false;
    this.selDrag = null;
    this.floatDrag = null;
    this.hooks.onSelection?.();
    return true;
  }

  private drawSelection(g: CanvasRenderingContext2D, ox: number, oy: number, cs: number): void {
    const { cols, rows } = this.scheme!;
    const f = this.float;
    if (f) {
      const px = cs * this.dpr;
      const stickCells = new Set<number>();
      for (const t of f.sticks) {
        for (let k = 0; k < t.len; k++) stickCells.add((t.dir === 'v' ? t.r + k : t.r) * f.w + (t.dir === 'h' ? t.c + k : t.c));
      }
      g.globalAlpha = 0.92;
      for (let y = 0; y < f.h; y++) {
        const r = f.r + y;
        if (r < 0 || r >= rows) continue;
        for (let x = 0; x < f.w; x++) {
          const c = f.c + x;
          const v = f.cells[y * f.w + x];
          if (!v || c < 0 || c >= cols || stickCells.has(y * f.w + x)) continue;
          const col = this.byId.get(v);
          if (col) g.drawImage(beadSprite(col, px), ox + this.rowOffset(r) + c * cs, oy + r * cs, cs, cs);
        }
      }
      for (const t of f.sticks) {
        const col = this.byId.get(f.cells[t.r * f.w + t.c]);
        const r = f.r + t.r;
        if (!col || r < 0 || r >= rows) continue;
        drawStick(g, ox + this.rowOffset(r) + (f.c + t.c) * cs, oy + r * cs, t.dir === 'h' ? t.len * cs : cs, t.dir === 'v' ? t.len * cs : cs, col, cs);
      }
      g.globalAlpha = 1;
    }
    const q = this.floatRect() ?? this.sel;
    if (!q) return;
    const x = ox + q.c0 * cs;
    const y = oy + q.r0 * cs;
    const w = (q.c1 - q.c0 + 1) * cs + (this.isBrick ? cs / 2 : 0);
    const h = (q.r1 - q.r0 + 1) * cs;
    g.fillStyle = f ? 'rgba(85,117,113,0.08)' : 'rgba(85,117,113,0.14)';
    g.fillRect(x, y, w, h);
    g.lineWidth = 1.5;
    g.strokeStyle = '#fff';
    g.setLineDash([]);
    g.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
    g.strokeStyle = '#2F4F4B';
    g.setLineDash([5, 4]);
    g.lineDashOffset = -this.dashT;
    g.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
    g.setLineDash([]);
  }

  // ---------- ввід ----------
  private bind(): void {
    const cv = this.cv;
    cv.addEventListener('pointerdown', (e) => this.onDown(e));
    cv.addEventListener('pointermove', (e) => this.onMove(e));
    cv.addEventListener('pointerup', (e) => this.onUp(e));
    cv.addEventListener('pointercancel', (e) => this.onUp(e, true));
    cv.addEventListener('pointerleave', () => {
      this.hover = -1;
      this.draw();
    });
    cv.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private local(e: PointerEvent | WheelEvent): Point {
    const rect = this.cv.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onDown(e: PointerEvent): void {
    if (!this.scheme) return;
    this.cv.setPointerCapture(e.pointerId);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 2) {
      // другий палець: скасовуємо почату лінію і переходимо до жесту
      if (this.stroke) {
        if (this.stroke.changed) this.restore(this.stroke.snap);
        this.stroke = null;
        this.draw();
      }
      this.selDrag = null;
      this.floatDrag = null;
      const [a, b] = [...this.pointers.values()];
      this.pinch = {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
        z: this.zoom,
        t: performance.now(),
        moved: false,
      };
      this.pan = null;
      return;
    }
    if (this.pointers.size > 2) return;

    const wantsPan = this.tool === 'hand' || this.spaceHeld || e.button === 1 || e.button === 2;
    if (wantsPan) {
      this.pan = { x: p.x, y: p.y, ox: this.ox, oy: this.oy };
      this.cv.style.cursor = 'grabbing';
      return;
    }

    if (this.mode === 'track') {
      if (this.axis === 'rows') {
        const r = this.rowAt(p.y);
        if (r >= 0) this.hooks.onLineSelect?.(r);
      } else {
        const i = this.cellAt(p.x, p.y);
        if (i >= 0) this.hooks.onLineSelect?.(i % this.scheme.cols);
      }
      return;
    }

    if (this.tool === 'select') return this.selectDown(p, e);
    const i = this.cellAt(p.x, p.y);
    if (i < 0) {
      this.pan = { x: p.x, y: p.y, ox: this.ox, oy: this.oy };
      return;
    }
    if (this.tool === 'fill') return this.flood(i);
    if (this.tool === 'picker') {
      const v = this.cells[i];
      const k = this.stickAt[i];
      if (k >= 0) this.stickDir = this.sticks[k].dir;
      if (v) this.hooks.onPick?.(v);
      return;
    }
    if (this.bugle && !this.canPlaceStick()) return;
    const snap = this.state();
    this.stroke = { snap, last: i, changed: false };
    this.stroke.changed = this.paint(i);
    this.draw();
  }

  private onMove(e: PointerEvent): void {
    if (!this.scheme) return;
    const p = this.local(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);

    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      if (Math.abs(d - this.pinch.d) > 10 || Math.hypot(mx - this.pinch.mx, my - this.pinch.my) > 10) this.pinch.moved = true;
      if (this.pinch.moved) {
        this.ox += mx - this.pinch.mx;
        this.oy += my - this.pinch.my;
        this.pinch.mx = mx;
        this.pinch.my = my;
        this.setZoom((this.pinch.z * d) / this.pinch.d, mx, my);
      }
      return;
    }
    if (this.pan) {
      this.ox = this.pan.ox + (p.x - this.pan.x);
      this.oy = this.pan.oy + (p.y - this.pan.y);
      this.draw();
      return;
    }
    if (this.selectMove(p)) return;
    if (this.stroke) {
      const i = this.cellAt(p.x, p.y);
      if (i >= 0 && i !== this.stroke.last) {
        this.stroke.changed = this.paintLine(this.stroke.last, i) || this.stroke.changed;
        this.stroke.last = i;
        this.draw();
      }
      return;
    }
    if (e.pointerType === 'mouse' && this.tool === 'select' && this.mode === 'draw') {
      const q = this.floatRect() ?? this.sel;
      this.cv.style.cursor = q && this.inRect(this.rcAt(p.x, p.y), q) ? 'move' : 'crosshair';
      return;
    }
    if (e.pointerType === 'mouse') {
      const i = this.mode === 'draw' ? this.cellAt(p.x, p.y) : -1;
      if (i !== this.hover) {
        this.hover = i;
        this.draw();
      }
    }
  }

  private onUp(e: PointerEvent, cancelled = false): void {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size === 0) {
        const quick = performance.now() - this.pinch.t < 300;
        if (!this.pinch.moved && quick && !cancelled && this.mode === 'draw') {
          if (this.undo()) this.hooks.onToast?.('Скасовано дотиком двох пальців');
        }
        this.pinch = null;
      }
      return;
    }
    if (this.pan) {
      this.pan = null;
      this.updateCursor();
    }
    if (this.selectUp()) return;
    if (this.stroke) {
      const st = this.stroke;
      this.stroke = null;
      if (st.changed) {
        this.hist.push(st.snap);
        if (this.hist.length > MAX_HISTORY) this.hist.shift();
        this.fut = [];
        this.commitToScheme();
      }
    }
  }

  private onWheel(e: WheelEvent): void {
    if (!this.scheme) return;
    e.preventDefault();
    const p = this.local(e);
    if (e.ctrlKey || e.metaKey) {
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.01), p.x, p.y);
    } else {
      this.ox -= e.shiftKey ? e.deltaY : e.deltaX;
      this.oy -= e.shiftKey ? 0 : e.deltaY;
      this.draw();
    }
  }

  updateCursor(): void {
    this.cv.style.cursor =
      this.tool === 'hand' || this.spaceHeld ? 'grab' : this.mode === 'track' ? 'pointer' : this.tool === 'picker' ? 'copy' : 'crosshair';
  }

  // ---------- рендер ----------
  resize(): void {
    const parent = this.cv.parentElement!;
    const dpr = window.devicePixelRatio || 1;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    this.cv.width = Math.round(w * dpr);
    this.cv.height = Math.round(h * dpr);
    this.cv.style.width = w + 'px';
    this.cv.style.height = h + 'px';
    this.dpr = dpr;
    // помітна зміна розміру (поворот планшета, інше вікно) — вміщуємо схему заново
    if (this.lastW && (Math.abs(w - this.lastW) > 120 || Math.abs(h - this.lastH) > 160)) this.needFit = true;
    if (w > 0 && h > 0) {
      this.lastW = w;
      this.lastH = h;
    }
    if (this.needFit && this.scheme && w > 0 && h > 0) {
      this.needFit = false;
      this.fit();
    }
    this.drawNow();
  }

  draw(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.drawNow();
    });
  }

  private drawNow(): void {
    const g = this.g;
    const dpr = this.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = this.cv.width / dpr;
    const H = this.cv.height / dpr;
    g.clearRect(0, 0, W, H);
    const scheme = this.scheme;
    if (!scheme) return;

    const { cols, rows } = scheme;
    const bg = BACKGROUNDS[scheme.bg] ?? BACKGROUNDS.light;
    const cs = this.cs;
    const { w, h } = this.contentSize();
    const ox = this.ox;
    const oy = this.oy;

    // аркуш
    g.fillStyle = '#ffffff';
    g.shadowColor = 'rgba(30,40,38,0.10)';
    g.shadowBlur = 16;
    g.shadowOffsetY = 2;
    roundRectPath(g, ox - GUTTER - PAD, oy - PAD, w + GUTTER + PAD * 2, h + PAD * 2, 12);
    g.fill();
    g.shadowColor = 'transparent';
    g.fillStyle = bg.fill;
    g.fillRect(ox - 4, oy - 4, w + 8, h + 8);

    // видимий діапазон
    const r0 = Math.max(0, Math.floor(-oy / cs));
    const r1 = Math.min(rows - 1, Math.ceil((H - oy) / cs));
    const c0 = Math.max(0, Math.floor(-ox / cs) - 1);
    const c1 = Math.min(cols - 1, Math.ceil((W - ox) / cs));

    // лінії сітки під порожніми клітинками
    if (this.showGrid && cs >= 5) {
      g.strokeStyle = bg.line;
      g.lineWidth = 1;
      g.beginPath();
      for (let r = r0; r <= r1; r++) {
        const off = this.rowOffset(r);
        for (let c = c0; c <= c1; c++) {
          if (!this.cells[r * cols + c]) {
            g.rect(Math.round(ox + off + c * cs) + 0.5, Math.round(oy + r * cs) + 0.5, Math.round(cs) - 1, Math.round(cs) - 1);
          }
        }
      }
      g.stroke();
    }

    // намистини
    const px = cs * dpr;
    for (let r = r0; r <= r1; r++) {
      const off = this.rowOffset(r);
      for (let c = c0; c <= c1; c++) {
        const i = r * cols + c;
        const v = this.cells[i];
        if (!v || this.stickAt[i] >= 0) continue;
        const col = this.byId.get(v);
        if (col) g.drawImage(beadSprite(col, px), ox + off + c * cs, oy + r * cs, cs, cs);
      }
    }
    // палички
    for (const t of this.sticks) {
      const endR = t.dir === 'v' ? t.r + t.len - 1 : t.r;
      if (endR < r0 || t.r > r1) continue;
      const col = this.byId.get(this.cells[this.head(t)]);
      if (!col) continue;
      const x = ox + this.rowOffset(t.r) + t.c * cs;
      const y = oy + t.r * cs;
      drawStick(g, x, y, t.dir === 'h' ? t.len * cs : cs, t.dir === 'v' ? t.len * cs : cs, col, cs);
    }

    // режим плетіння
    const prog = scheme.progress;
    const byCols = this.mode === 'track' && this.axis === 'cols';
    if (this.mode === 'track' && !byCols) {
      g.fillStyle = bg.fill;
      g.globalAlpha = 0.68;
      for (const r of prog.done) {
        if (r >= r0 && r <= r1) g.fillRect(ox - 2, oy + r * cs, w + 4, cs);
      }
      g.globalAlpha = 1;
      const y = oy + prog.row * cs;
      g.strokeStyle = 'rgba(85,117,113,0.28)';
      g.lineWidth = 6;
      g.strokeRect(ox - 4, y - 1, w + 8, cs + 2);
      g.strokeStyle = '#557571';
      g.lineWidth = 2;
      g.strokeRect(ox - 4, y - 1, w + 8, cs + 2);
    }
    if (byCols) {
      // стовпчик у цеглі зміщується через ряд, тому малюємо кожну клітинку окремо
      g.fillStyle = bg.fill;
      g.globalAlpha = 0.68;
      for (const c of prog.doneCols ?? []) {
        for (let r = r0; r <= r1; r++) g.fillRect(ox + this.rowOffset(r) + c * cs, oy + r * cs, cs, cs);
      }
      g.globalAlpha = 1;
      const c = prog.col ?? 0;
      for (const [color, width] of [['rgba(85,117,113,0.28)', 6], ['#557571', 2]] as const) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        for (let r = r0; r <= r1; r++) g.rect(ox + this.rowOffset(r) + c * cs - 1, oy + r * cs - 1, cs + 2, cs + 2);
        g.stroke();
      }
      // номер поточного стовпчика над схемою
      const lx = ox + c * cs + cs / 2 + (this.isBrick ? cs / 4 : 0);
      g.font = `600 ${Math.max(9, Math.min(11, cs * 0.6))}px Inter, system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.fillStyle = '#557571';
      roundRectPath(g, lx - 12, oy - PAD - 4, 24, 14, 4);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(String(c + 1), lx, oy - PAD + 9);
    }

    // підсвітка клітинки під курсором
    if (this.hover >= 0 && this.mode === 'draw' && !this.stroke && this.tool !== 'hand' && this.tool !== 'select') {
      const cellsHi = this.footprint(this.hover);
      const r = Math.floor(cellsHi[0] / cols);
      const c = cellsHi[0] % cols;
      const horiz = this.stickDir === 'h' || cellsHi.length === 1;
      const n = cellsHi.length;
      g.strokeStyle = '#557571';
      g.lineWidth = 1.5;
      g.strokeRect(ox + this.rowOffset(r) + c * cs + 0.75, oy + r * cs + 0.75, (horiz ? n : 1) * cs - 1.5, (horiz ? 1 : n) * cs - 1.5);
    }

    if (this.mode === 'draw') this.drawSelection(g, ox, oy, cs);

    // номери рядів
    const step = cs >= 11 ? 1 : cs >= 6 ? 5 : 10;
    const fs = Math.max(8, Math.min(12, cs * 0.62));
    g.font = `500 ${fs}px Inter, system-ui, sans-serif`;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let r = r0; r <= r1; r++) {
      const n = r + 1;
      const current = this.mode === 'track' && !byCols && r === prog.row;
      if (!current && n % step !== 0 && n !== 1) continue;
      const y = oy + r * cs + cs / 2;
      if (current) {
        g.fillStyle = '#557571';
        roundRectPath(g, ox - GUTTER + 2, y - Math.max(8, cs / 2), GUTTER - 10, Math.max(16, cs), 4);
        g.fill();
        g.fillStyle = '#fff';
      } else g.fillStyle = '#6B7673';
      g.fillText(String(n), ox - 10, y);
    }
  }

  /** Знімок схеми для друку / PDF. */
  renderImage(cellPx = 18): HTMLCanvasElement {
    const scheme = this.scheme!;
    const { cols, rows } = scheme;
    const gutter = 36;
    const extra = this.isBrick ? cellPx / 2 : 0;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(gutter + cols * cellPx + extra + 8);
    cv.height = rows * cellPx + 8;
    const g = cv.getContext('2d')!;
    const bg = BACKGROUNDS[scheme.bg] ?? BACKGROUNDS.light;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = bg.fill;
    g.fillRect(gutter, 0, cols * cellPx + extra + 8, cv.height);
    g.font = `500 ${Math.round(cellPx * 0.55)}px Inter, system-ui, sans-serif`;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let r = 0; r < rows; r++) {
      const off = this.isBrick && r % 2 ? cellPx / 2 : 0;
      g.fillStyle = '#555';
      g.fillText(String(r + 1), gutter - 6, 4 + r * cellPx + cellPx / 2);
      for (let c = 0; c < cols; c++) {
        const v = this.cells[r * cols + c];
        const x = gutter + 4 + off + c * cellPx;
        const y = 4 + r * cellPx;
        if (v && this.stickAt[r * cols + c] >= 0) continue;
        const col = v ? this.byId.get(v) : undefined;
        if (col) g.drawImage(beadSprite(col, cellPx), x, y, cellPx, cellPx);
        else {
          g.strokeStyle = bg.line;
          g.strokeRect(x + 0.5, y + 0.5, cellPx - 1, cellPx - 1);
        }
      }
    }
    for (const t of this.sticks) {
      const col = this.byId.get(this.cells[this.head(t)]);
      if (!col) continue;
      const off = this.isBrick && t.r % 2 ? cellPx / 2 : 0;
      drawStick(g, gutter + 4 + off + t.c * cellPx, 4 + t.r * cellPx, t.dir === 'h' ? t.len * cellPx : cellPx, t.dir === 'v' ? t.len * cellPx : cellPx, col, cellPx);
    }
    return cv;
  }
}
