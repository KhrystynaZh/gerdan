// Довідкові дані: покриття, фони канви, стартова палітра та демо-візерунки.
import type { BeadColor, CanvasBg, ColorGroup, Finish, Layout, Scheme } from './types';

export const FINISHES: Record<Finish, string> = {
  opaque: 'непрозорий',
  pearl: 'перламутровий',
  silver_lined: 'вогник',
  matte: 'матовий',
  metallic: 'металік',
  transparent: 'прозорий',
};

/** Множина для фільтрів. */
export const FINISH_FILTERS: Record<Finish, string> = {
  opaque: 'Непрозорі',
  pearl: 'Перламутр',
  silver_lined: 'Вогник',
  matte: 'Матові',
  metallic: 'Металік',
  transparent: 'Прозорі',
};

export const COLOR_GROUPS: Record<ColorGroup, string> = {
  white: 'Білі',
  black: 'Чорні й сірі',
  red: 'Червоні й рожеві',
  orange: 'Помаранчеві',
  yellow: 'Жовті',
  green: 'Зелені',
  blue: 'Сині',
  purple: 'Фіолетові',
  brown: 'Коричневі',
  gold_silver: 'Золото й срібло',
};

/** Старі значення покриття з попередніх версій. */
export function normalizeFinish(f: string): Finish {
  if (f === 'glossy') return 'opaque';
  return (f in FINISHES ? f : 'opaque') as Finish;
}

export const LAYOUTS: Record<Layout, { label: string; short: string; hint: string }> = {
  square: { label: 'Квадратна сітка', short: 'Квадратна', hint: 'Square / Loom' },
  brick: { label: 'Цегляна кладка / Пейот', short: 'Цегла / Пейот', hint: 'Brick / Peyote' },
};

export interface Background {
  label: string;
  fill: string;
  line: string;
  text: string;
}

export const BACKGROUNDS: Record<CanvasBg, Background> = {
  light: { label: 'Світлий', fill: '#FBFBF9', line: '#DCE0DE', text: '#6B7673' },
  dark: { label: 'Темний', fill: '#2B2F33', line: '#454B50', text: '#AEB6B3' },
  grey: { label: 'Сірий', fill: '#A9AEB0', line: '#969B9D', text: '#3A4442' },
};

// Стартова палітра — записи з базового каталогу (public/data/catalog.json); кількості умовні.
export const DEFAULT_PALETTE: BeadColor[] = [
  { id: 1, brand: 'Preciosa', code: '33210', name: 'Синій волошковий', finish: 'opaque', hex: '#234B8E', group: 'blue', qty: 450, stock: true },
  { id: 2, brand: 'Preciosa', code: '83190', name: 'Гірчичний теплий', finish: 'opaque', hex: '#C99626', group: 'yellow', qty: 1200, stock: true },
  { id: 3, brand: 'Preciosa', code: '33310', name: 'Темно-синій (індиго)', finish: 'opaque', hex: '#16264C', group: 'blue', qty: 850, stock: true },
  { id: 4, brand: 'Preciosa', code: '28511', name: 'Срібло гальванізоване', finish: 'metallic', hex: '#CFD4DC', group: 'gold_silver', qty: 340, stock: true },
  { id: 5, brand: 'Preciosa', code: '93190', name: 'Теракотовий теплий', finish: 'opaque', hex: '#C95A3B', group: 'orange', qty: 900, stock: true },
  { id: 6, brand: 'Preciosa', code: '97050', name: 'Ніжно-рожевий (вогник)', finish: 'silver_lined', hex: '#F29BB2', hexCore: '#FCE4EC', group: 'red', qty: 600, stock: true },
  { id: 7, brand: 'Preciosa', code: '63030', name: 'Морська хвиля (тіл)', finish: 'opaque', hex: '#1E6B7B', group: 'blue', qty: 700, stock: true },
  { id: 8, brand: 'Preciosa', code: '03050', name: 'Білий алебастр (молочний)', finish: 'opaque', hex: '#EDEAE2', group: 'white', qty: 2000, stock: true },
  { id: 9, brand: 'Miyuki', code: 'DB-0031', name: 'Золотий 24Kt (24Kt Gold Plated)', finish: 'metallic', hex: '#D9A84E', group: 'gold_silver', qty: 0, stock: false },
  { id: 10, brand: 'Preciosa', code: '90090', name: 'Гранат темний прозорий', finish: 'transparent', hex: '#69121E', group: 'red', qty: 0, stock: false },
];

/** Ромбовий орнамент у дусі логотипа. map перефарбовує базові id. */
export function makeRhombus(cols: number, rows: number, map: Record<number, number> | null = null): number[] {
  const g = new Array<number>(cols * rows).fill(0);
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
      g[r * cols + c] = map ? (map[id] ?? id) : id;
    }
  }
  return g;
}

/** Окремий ромб-медальйон, як на іконці застосунку. */
export function makeMedallion(size: number): number[] {
  const g = new Array<number>(size * size).fill(0);
  const m = (size - 1) / 2;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const d = Math.abs(r - m) + Math.abs(c - m);
      const q = Math.max(Math.abs(r - m), Math.abs(c - m));
      let id: number;
      if (d > m + 0.5) id = 0;
      else if (d > m - 0.5) id = 7;
      else if (d > m - 1.5) id = 2;
      else if (d <= 1) id = 3;
      else if (d <= 2) id = 2;
      else if (d <= 3) id = (r + c) % 2 ? 3 : 8;
      else if (q <= 2.5 && d <= 5) id = 7;
      else if ((d | 0) % 4 === 0) id = 7;
      else if (Math.abs(r - m) < 1.5 || Math.abs(c - m) < 1.5) id = 8;
      else id = d % 3 < 1.5 ? 5 : 8;
      g[r * size + c] = id;
    }
  }
  return g;
}

export function seedSchemes(): Scheme[] {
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
