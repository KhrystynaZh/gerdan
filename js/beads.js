// Малювання намистин: спрайти з відблиском і тінню, кешовані за кольором і розміром.

const cache = new Map();

export function clearBeadCache() {
  cache.clear();
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function shade(hex, amount) {
  const c = rgb(hex);
  const t = amount < 0 ? 0 : 255;
  const p = Math.abs(amount);
  return `rgb(${c.map((v) => Math.round(v + (t - v) * p)).join(',')})`;
}

function roundRect(g, x, y, w, h, r) {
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

// Повертає canvas розміром size×size пікселів пристрою.
export function beadSprite(color, size) {
  const s = Math.max(2, Math.round(size));
  const key = `${color.id}|${color.hex}|${color.finish}|${s}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  const pad = Math.max(0.5, s * 0.07);
  const w = s - pad * 2;
  const r = w * 0.34;
  const h = color.hex;

  roundRect(g, pad, pad, w, w, r);
  let fill;
  if (color.finish === 'metallic') {
    fill = g.createLinearGradient(pad, pad, pad + w, pad + w);
    fill.addColorStop(0, shade(h, 0.6));
    fill.addColorStop(0.38, h);
    fill.addColorStop(0.68, shade(h, -0.35));
    fill.addColorStop(1, shade(h, 0.35));
  } else {
    const lift = color.finish === 'matte' ? 0.22 : color.finish === 'transparent' ? 0.3 : 0.1;
    fill = g.createRadialGradient(pad + w * 0.4, pad + w * 0.35, 0, pad + w / 2, pad + w / 2, w * 0.75);
    fill.addColorStop(0, shade(h, lift));
    fill.addColorStop(0.58, h);
    fill.addColorStop(1, shade(h, color.finish === 'matte' ? -0.2 : -0.35));
  }
  g.globalAlpha = color.finish === 'transparent' ? 0.82 : 1;
  g.fillStyle = fill;
  g.fill();
  g.globalAlpha = 1;

  // контур знизу для об'єму
  if (s >= 6) {
    g.strokeStyle = 'rgba(0,0,0,0.16)';
    g.lineWidth = Math.max(0.5, s * 0.04);
    g.stroke();
  }

  // отвір намистини
  if (s >= 16) {
    g.beginPath();
    g.arc(s / 2, s / 2, w * 0.11, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fill();
  }

  // відблиск
  if (color.finish !== 'matte' && s >= 5) {
    const hx = pad + w * 0.3;
    const hy = pad + w * 0.27;
    const hl = g.createRadialGradient(hx, hy, 0, hx, hy, w * 0.24);
    hl.addColorStop(0, color.finish === 'transparent' ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.8)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl;
    g.fillRect(pad, pad, w, w);
  }

  cache.set(key, cv);
  return cv;
}

// CSS-фон для круглих зразків у списках.
export function swatchCss(color) {
  const h = color.hex;
  if (color.finish === 'metallic') {
    return `linear-gradient(135deg, ${shade(h, 0.6)} 0%, ${h} 38%, ${shade(h, -0.35)} 68%, ${shade(h, 0.35)} 100%)`;
  }
  const hi = color.finish === 'matte' ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.75)';
  return `radial-gradient(circle at 32% 28%, ${hi} 0 9%, rgba(255,255,255,0) 26%), radial-gradient(circle at 50% 45%, ${shade(h, 0.12)} 0%, ${h} 58%, ${shade(h, -0.3)} 100%)`;
}
