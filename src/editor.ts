// Полотно схеми: малювання на canvas, інструменти, історія, жести миші та сенсора.
import { BACKGROUNDS } from './data';
import { beadSprite, roundRectPath } from './beads';
import type { Axis, BeadColor, Mode, Scheme, Tool } from './types';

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
}

export type Anchor = 'start' | 'center' | 'end';

export interface Run {
  id: number;
  n: number;
}

interface Point {
  x: number;
  y: number;
}
interface Stroke {
  snap: Uint16Array;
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
  hist: Uint16Array[] = [];
  fut: Uint16Array[] = [];

  private readonly cv: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly hooks: EditorHooks;
  private scheme: Scheme | null = null;
  private cells: Uint16Array = new Uint16Array(0);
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
    this.hist = [];
    this.fut = [];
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
    for (const v of this.cells) {
      if (v) {
        map.set(v, (map.get(v) || 0) + 1);
        total++;
      }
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
      const v = axis === 'rows' ? this.cells[index * cols + k] : this.cells[k * cols + index];
      const last = runs[runs.length - 1];
      if (last && last.id === v) last.n++;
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
    this.scheme.updatedAt = Date.now();
    this.hooks.onChange?.();
  }

  // ---------- налаштування ----------
  setTool(t: Tool): void {
    this.tool = t;
    this.updateCursor();
  }

  setMode(m: Mode): void {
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
  private snapshot(): void {
    this.hist.push(this.cells.slice());
    if (this.hist.length > MAX_HISTORY) this.hist.shift();
    this.fut = [];
  }

  undo(): boolean {
    const prev = this.hist.pop();
    if (!prev) return false;
    this.fut.push(this.cells);
    this.cells = prev;
    this.commitToScheme();
    this.draw();
    return true;
  }

  redo(): boolean {
    const next = this.fut.pop();
    if (!next) return false;
    this.hist.push(this.cells);
    this.cells = next;
    this.commitToScheme();
    this.draw();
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
    const v = this.tool === 'eraser' ? 0 : this.color;
    const pts: [number, number][] = [[r, c]];
    if (this.symV) pts.push([r, cols - 1 - c]);
    if (this.symH) pts.push([rows - 1 - r, c]);
    if (this.symV && this.symH) pts.push([rows - 1 - r, cols - 1 - c]);
    let changed = false;
    for (const [rr, cc] of pts) {
      const k = rr * cols + cc;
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
      changed = this.paint(r * cols + c) || changed;
    }
    return changed;
  }

  private flood(i: number): void {
    const { cols, rows } = this.scheme!;
    const from = this.cells[i];
    const to = this.color;
    if (from === to) return;
    this.snapshot();
    const stack = [i];
    while (stack.length) {
      const k = stack.pop()!;
      if (this.cells[k] !== from) continue;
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
    this.hist = [];
    this.fut = [];
    this.commitToScheme();
    this.fit();
  }

  clearAll(): void {
    this.snapshot();
    this.cells.fill(0);
    this.commitToScheme();
    this.draw();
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
        if (this.stroke.changed) this.cells = this.stroke.snap;
        this.stroke = null;
        this.draw();
      }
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

    const i = this.cellAt(p.x, p.y);
    if (i < 0) {
      this.pan = { x: p.x, y: p.y, ox: this.ox, oy: this.oy };
      return;
    }
    if (this.tool === 'fill') return this.flood(i);
    if (this.tool === 'picker') {
      const v = this.cells[i];
      if (v) this.hooks.onPick?.(v);
      return;
    }
    const snap = this.cells.slice();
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
    if (this.stroke) {
      const i = this.cellAt(p.x, p.y);
      if (i >= 0 && i !== this.stroke.last) {
        this.stroke.changed = this.paintLine(this.stroke.last, i) || this.stroke.changed;
        this.stroke.last = i;
        this.draw();
      }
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
        const v = this.cells[r * cols + c];
        if (!v) continue;
        const col = this.byId.get(v);
        if (col) g.drawImage(beadSprite(col, px), ox + off + c * cs, oy + r * cs, cs, cs);
      }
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
    if (this.hover >= 0 && this.mode === 'draw' && !this.stroke && this.tool !== 'hand') {
      const r = Math.floor(this.hover / cols);
      const c = this.hover % cols;
      g.strokeStyle = '#557571';
      g.lineWidth = 1.5;
      g.strokeRect(ox + this.rowOffset(r) + c * cs + 0.75, oy + r * cs + 0.75, cs - 1.5, cs - 1.5);
    }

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
        const col = v ? this.byId.get(v) : undefined;
        if (col) g.drawImage(beadSprite(col, cellPx), x, y, cellPx, cellPx);
        else {
          g.strokeStyle = bg.line;
          g.strokeRect(x + 0.5, y + 0.5, cellPx - 1, cellPx - 1);
        }
      }
    }
    return cv;
  }
}
