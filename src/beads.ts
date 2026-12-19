// Малювання намистин: спрайти з відблиском і тінню, кешовані за кольором і розміром.
import type { BeadColor } from './types';

type BeadLook = Pick<BeadColor, 'hex' | 'finish' | 'hexCore'>;

const LIFT: Record<BeadColor['finish'], number> = {
  opaque: 0.1,
  pearl: 0.35,
  silver_lined: 0.25,
  matte: 0.22,
  metallic: 0,
  transparent: 0.3,
};

const cache = new Map<string, HTMLCanvasElement>();

export function clearBeadCache(): void {
  cache.clear();
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function shade(hex: string, amount: number): string {
  const c = rgb(hex);
  const t = amount < 0 ? 0 : 255;
  const p = Math.abs(amount);
  return `rgb(${c.map((v) => Math.round(v + (t - v) * p)).join(',')})`;
}

export function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else {
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
}

/** Повертає canvas розміром size×size пікселів пристрою. */
export function beadSprite(color: BeadColor, size: number): HTMLCanvasElement {
  const s = Math.max(2, Math.round(size));
  const key = `${color.id}|${color.hex}|${color.hexCore ?? ''}|${color.finish}|${s}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  const pad = Math.max(0.5, s * 0.07);
  const w = s - pad * 2;
  const h = color.hex;

  roundRectPath(g, pad, pad, w, w, w * 0.34);
  let fill: CanvasGradient;
  if (color.finish === 'metallic') {
    fill = g.createLinearGradient(pad, pad, pad + w, pad + w);
    fill.addColorStop(0, shade(h, 0.6));
    fill.addColorStop(0.38, h);
    fill.addColorStop(0.68, shade(h, -0.35));
    fill.addColorStop(1, shade(h, 0.35));
  } else {
    fill = g.createRadialGradient(pad + w * 0.4, pad + w * 0.35, 0, pad + w / 2, pad + w / 2, w * 0.75);
    fill.addColorStop(0, shade(h, LIFT[color.finish]));
    fill.addColorStop(0.58, h);
    fill.addColorStop(1, shade(h, color.finish === 'matte' ? -0.2 : color.finish === 'pearl' ? -0.14 : -0.35));
  }
  g.globalAlpha = color.finish === 'transparent' ? 0.82 : color.finish === 'silver_lined' ? 0.9 : 1;
  g.fillStyle = fill;
  g.fill();
  g.globalAlpha = 1;

  // «вогник»: світла срібна серцевина всередині прозорої намистини
  if (color.finish === 'silver_lined' && s >= 6) {
    const core = color.hexCore ?? shade(h, 0.6);
    const cw = w * 0.46;
    const cx = (s - cw) / 2;
    const cg = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, cw * 0.75);
    cg.addColorStop(0, '#ffffff');
    cg.addColorStop(0.55, core);
    cg.addColorStop(1, h);
    roundRectPath(g, cx, cx, cw, cw, cw * 0.2);
    g.fillStyle = cg;
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 1;
    roundRectPath(g, pad, pad, w, w, w * 0.34);
  }

  // перламутр: м'який широкий полиск
  if (color.finish === 'pearl' && s >= 5) {
    const sh = g.createLinearGradient(pad, pad, pad + w, pad + w);
    sh.addColorStop(0, 'rgba(255,255,255,0.55)');
    sh.addColorStop(0.45, 'rgba(255,240,250,0.12)');
    sh.addColorStop(0.7, 'rgba(220,235,255,0.18)');
    sh.addColorStop(1, 'rgba(0,0,0,0.05)');
    g.fillStyle = sh;
    g.fill();
  }

  // контур для об'єму
  if (s >= 6) {
    g.strokeStyle = 'rgba(0,0,0,0.16)';
    g.lineWidth = Math.max(0.5, s * 0.04);
    g.stroke();
  }

  // отвір намистини
  if (s >= 16 && color.finish !== 'silver_lined') {
    g.beginPath();
    g.arc(s / 2, s / 2, w * 0.11, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fill();
  }

  // відблиск
  if (color.finish !== 'matte' && color.finish !== 'pearl' && s >= 5) {
    const hx = pad + w * 0.3;
    const hy = pad + w * 0.27;
    const hl = g.createRadialGradient(hx, hy, 0, hx, hy, w * 0.24);
    hl.addColorStop(0, color.finish === 'transparent' || color.finish === 'silver_lined' ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.8)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl;
    g.fillRect(pad, pad, w, w);
  }

  cache.set(key, cv);
  return cv;
}

/**
 * Паличка (стеклярус) на кілька клітинок: видовжена трубочка з поздовжнім відблиском.
 * x, y, w, h — прямокутник клітинок, cs — розмір однієї клітинки (CSS px).
 */
export function drawStick(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: BeadColor, cs: number): void {
  const pad = Math.max(0.5, cs * 0.09);
  const bx = x + pad, by = y + pad, bw = w - pad * 2, bh = h - pad * 2;
  const horizontal = bw >= bh;
  const thick = horizontal ? bh : bw;
  const hx = color.hex;
  // градієнт поперек палички: світла смуга зверху/зліва, темний край знизу/справа
  const gr = horizontal ? g.createLinearGradient(0, by, 0, by + bh) : g.createLinearGradient(bx, 0, bx + bw, 0);
  if (color.finish === 'metallic') {
    gr.addColorStop(0, shade(hx, 0.55));
    gr.addColorStop(0.35, hx);
    gr.addColorStop(0.7, shade(hx, -0.4));
    gr.addColorStop(1, shade(hx, 0.25));
  } else {
    gr.addColorStop(0, shade(hx, LIFT[color.finish] + 0.12));
    gr.addColorStop(0.45, hx);
    gr.addColorStop(1, shade(hx, color.finish === 'matte' ? -0.22 : -0.38));
  }
  roundRectPath(g, bx, by, bw, bh, thick * 0.32);
  g.globalAlpha = color.finish === 'transparent' ? 0.82 : color.finish === 'silver_lined' ? 0.9 : 1;
  g.fillStyle = gr;
  g.fill();
  g.globalAlpha = 1;

  // вогник: срібна серцевина вздовж палички
  if (color.finish === 'silver_lined' && cs >= 6) {
    const core = color.hexCore ?? shade(hx, 0.6);
    const ct = thick * 0.38;
    const cx = horizontal ? bx + thick * 0.3 : bx + (bw - ct) / 2;
    const cy = horizontal ? by + (bh - ct) / 2 : by + thick * 0.3;
    const cw = horizontal ? bw - thick * 0.6 : ct;
    const ch = horizontal ? ct : bh - thick * 0.6;
    const cg = horizontal ? g.createLinearGradient(0, cy, 0, cy + ch) : g.createLinearGradient(cx, 0, cx + cw, 0);
    cg.addColorStop(0, core);
    cg.addColorStop(0.5, '#ffffff');
    cg.addColorStop(1, core);
    roundRectPath(g, cx, cy, cw, ch, ct * 0.3);
    g.fillStyle = cg;
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 1;
  }

  roundRectPath(g, bx, by, bw, bh, thick * 0.32);
  if (color.finish === 'pearl') {
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fill();
  }
  if (cs >= 6) {
    g.strokeStyle = 'rgba(0,0,0,0.18)';
    g.lineWidth = Math.max(0.5, cs * 0.04);
    g.stroke();
  }
  // поздовжній відблиск
  if (color.finish !== 'matte' && cs >= 5) {
    const t = thick * 0.16;
    const sx = horizontal ? bx + thick * 0.35 : bx + thick * 0.2;
    const sy = horizontal ? by + thick * 0.2 : by + thick * 0.35;
    const sw = horizontal ? bw - thick * 0.7 : t;
    const sh = horizontal ? t : bh - thick * 0.7;
    roundRectPath(g, sx, sy, sw, sh, t / 2);
    g.fillStyle = color.finish === 'pearl' ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.7)';
    g.fill();
  }
}

/** CSS-фон для круглих зразків у списках. */
export function swatchCss(color: BeadLook): string {
  const h = color.hex;
  if (color.finish === 'metallic') {
    return `linear-gradient(135deg, ${shade(h, 0.6)} 0%, ${h} 38%, ${shade(h, -0.35)} 68%, ${shade(h, 0.35)} 100%)`;
  }
  if (color.finish === 'silver_lined') {
    const core = color.hexCore ?? shade(h, 0.6);
    return `radial-gradient(circle at 32% 28%, rgba(255,255,255,0.9) 0 8%, rgba(255,255,255,0) 22%), radial-gradient(circle at 50% 50%, #fff 0 12%, ${core} 26%, ${h} 46%, ${shade(h, -0.3)} 100%)`;
  }
  if (color.finish === 'pearl') {
    return `linear-gradient(135deg, rgba(255,255,255,0.6) 0%, rgba(255,240,250,0.1) 45%, rgba(220,235,255,0.25) 70%, rgba(0,0,0,0.06) 100%), radial-gradient(circle at 45% 40%, ${shade(h, 0.3)} 0%, ${h} 60%, ${shade(h, -0.14)} 100%)`;
  }
  const hi = color.finish === 'matte' ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.75)';
  return `radial-gradient(circle at 32% 28%, ${hi} 0 9%, rgba(255,255,255,0) 26%), radial-gradient(circle at 50% 45%, ${shade(h, LIFT[color.finish])} 0%, ${h} 58%, ${shade(h, -0.3)} 100%)`;
}
