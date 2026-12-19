// Довідкові дані: покриття, фони канви, стартова палітра та демо-візерунки.

export const FINISHES = {
  glossy: 'глянцевий',
  matte: 'матовий',
  transparent: 'прозорий',
  metallic: 'металік',
};

export const LAYOUTS = {
  square: { label: 'Квадратна сітка', short: 'Квадратна', hint: 'Square / Loom' },
  brick: { label: 'Цегляна кладка / Пейот', short: 'Цегла / Пейот', hint: 'Brick / Peyote' },
};

export const BACKGROUNDS = {
  light: { label: 'Світлий', fill: '#FBFBF9', line: '#DCE0DE', text: '#6B7673' },
  dark: { label: 'Темний', fill: '#2B2F33', line: '#454B50', text: '#AEB6B3' },
  grey: { label: 'Сірий', fill: '#A9AEB0', line: '#969B9D', text: '#3A4442' },
};

// Коди та назви — приклади; користувач редагує їх у «Моїй палітрі».
export const DEFAULT_PALETTE = [
  { id: 1, brand: 'Preciosa', code: '37100', name: 'Синій кобальт', finish: 'glossy', hex: '#3F6A93', qty: 450, stock: true },
  { id: 2, brand: 'Preciosa', code: '93140', name: 'Гірчичний', finish: 'matte', hex: '#D7A93F', qty: 1200, stock: true },
  { id: 3, brand: 'Preciosa', code: '23980', name: 'Чорнильний', finish: 'glossy', hex: '#26384A', qty: 850, stock: true },
  { id: 4, brand: 'Preciosa', code: '46102', name: 'Срібло', finish: 'metallic', hex: '#AEB4B8', qty: 340, stock: true },
  { id: 5, brand: 'Miyuki', code: '182', name: 'Теракота', finish: 'glossy', hex: '#D4624C', qty: 900, stock: true },
  { id: 6, brand: 'Preciosa', code: '02090', name: 'Пудровий рожевий', finish: 'transparent', hex: '#E2A6A3', qty: 600, stock: true },
  { id: 7, brand: 'Miyuki', code: '2442', name: 'Сіро-блакитний', finish: 'matte', hex: '#6E9497', qty: 700, stock: true },
  { id: 8, brand: 'Preciosa', code: '03050', name: 'Кремовий алебастр', finish: 'glossy', hex: '#F2ECDF', qty: 2000, stock: true },
  { id: 9, brand: 'Miyuki', code: '412', name: 'Бірюза', finish: 'glossy', hex: '#5FB0B4', qty: 0, stock: false },
  { id: 10, brand: 'Preciosa', code: '97060', name: 'Бордо', finish: 'transparent', hex: '#7B2433', qty: 0, stock: false },
];

// Ромбовий орнамент у дусі логотипа. map перефарбовує базові id.
export function makeRhombus(cols, rows, map = null) {
  const g = new Array(cols * rows).fill(0);
  const cy = (rows - 1) / 2;
  const half = (rows - 6) / 2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let id = 8;
      if (r === 0 || r === rows - 1) id = 3;
      else if (r === 1 || r === rows - 2) id = (c >> 1) % 2 ? 5 : 7;
      else if (r === 2 || r === rows - 3) id = 2;
      else {
        const dx = Math.abs((c % 20) - 9.5);
        const dy = Math.abs(r - cy);
        const d = dx + dy;
        if (d <= 2) id = 3;
        else if (d <= 3) id = 2;
        else if (d <= 5) id = 5;
        else if (d <= 6) id = 8;
        else if (d <= 7) id = 7;
        else if (d <= 8) id = 2;
        else {
          const e = 9.5 - dx + (half - dy);
          if (e <= 1.5) id = 5;
          else if (e <= 3) id = 7;
          else if (e <= 4) id = 2;
          else id = 8;
        }
      }
      g[r * cols + c] = map ? map[id] ?? id : id;
    }
  }
  return g;
}

// Окремий ромб-медальйон, як на іконці застосунку.
export function makeMedallion(size) {
  const g = new Array(size * size).fill(0);
  const m = (size - 1) / 2;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const d = Math.abs(r - m) + Math.abs(c - m);
      const q = Math.max(Math.abs(r - m), Math.abs(c - m));
      let id = 0;
      if (d > m + 0.5) id = 0;
      else if (d > m - 0.5) id = 7;
      else if (d > m - 1.5) id = 2;
      else if (d <= 1) id = 3;
      else if (d <= 2) id = 2;
      else if (d <= 3) id = (r + c) % 2 ? 3 : 8;
      else if (q <= 2.5 && d <= 5) id = 7;
      else if ((d | 0) % 4 === 0) id = 7;
      else if ((Math.abs(r - m) < 1.5 || Math.abs(c - m) < 1.5)) id = 8;
      else id = d % 3 < 1.5 ? 5 : 8;
      g[r * size + c] = id;
    }
  }
  return g;
}

export function seedSchemes() {
  const now = Date.now();
  return [
    {
      id: 's1', name: 'Ґердан «Ромби»', cols: 40, rows: 30, layout: 'brick', bg: 'light',
      cells: makeRhombus(40, 30), progress: { row: 3, done: [0, 1, 2] }, updatedAt: now,
    },
    {
      id: 's2', name: 'Медальйон', cols: 23, rows: 23, layout: 'square', bg: 'light',
      cells: makeMedallion(23), progress: { row: 0, done: [] }, updatedAt: now - 86400000,
    },
    {
      id: 's3', name: 'Браслет «Хвиля»', cols: 60, rows: 12, layout: 'square', bg: 'grey',
      cells: makeRhombus(60, 12, { 1: 7, 5: 1 }), progress: { row: 0, done: [] }, updatedAt: now - 3 * 86400000,
    },
  ];
}
