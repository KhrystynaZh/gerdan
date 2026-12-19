// Спільні типи даних Gerdan.

export type Finish = 'opaque' | 'pearl' | 'silver_lined' | 'matte' | 'metallic' | 'transparent';
export type ColorGroup = 'white' | 'black' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'brown' | 'gold_silver';
export type Layout = 'square' | 'brick';
export type CanvasBg = 'light' | 'dark' | 'grey';
export type Tool = 'pencil' | 'fill' | 'picker' | 'eraser' | 'hand' | 'select';
export type Mode = 'draw' | 'track';

/** Колір бісеру в палітрі користувача. id = 0 зарезервовано для порожньої клітинки. */
export interface BeadColor {
  id: number;
  brand: string;
  code: string;
  name: string;
  finish: Finish;
  /** Основний колір (зовнішній вигляд намистини). */
  hex: string;
  /** Колір серцевини для «вогника» (silver_lined). */
  hexCore?: string;
  group?: ColorGroup;
  /** Форма: звичайна бісеринка або паличка (стеклярус). За замовчуванням — бісеринка. */
  shape?: BeadShape;
  /** Довжина палички в клітинках (2–5). */
  length?: number;
  qty: number;
  stock: boolean;
}

export type BeadShape = 'bead' | 'bugle';
/** Напрям палички: горизонтально або вертикально. */
export type StickDir = 'h' | 'v';

/** Паличка на схемі: верхня ліва клітинка, довжина й напрям. Колір — у cells цієї клітинки. */
export interface Stick {
  r: number;
  c: number;
  len: number;
  dir: StickDir;
}

/** Запис файлу каталогу public/data/catalog.json (формат постачальника даних). */
export interface CatalogRecord {
  id: string;
  brand: string;
  code: string;
  nameUk: string;
  colorGroup: ColorGroup;
  hexPrimary: string;
  hexCore?: string;
  finish: Finish;
  /** Стеклярус: shape "bugle" і довжина в клітинках схеми. */
  shape?: BeadShape;
  lengthCells?: number;
  /** Довідково: довжина палички в міліметрах. */
  sizeMm?: number;
}

/** Запис каталогу у форматі застосунку. */
export type CatalogEntry = Pick<BeadColor, 'brand' | 'code' | 'name' | 'finish' | 'hex' | 'hexCore' | 'group' | 'shape' | 'length'> & { key: string };

/** Напрям плетіння: горизонтально (по рядах) або вертикально (по стовпчиках). */
export type Axis = 'rows' | 'cols';

export interface Progress {
  axis?: Axis;
  row: number;
  /** Сплетені ряди. */
  done: number[];
  col?: number;
  /** Сплетені стовпчики. */
  doneCols?: number[];
}

export interface Scheme {
  id: string;
  name: string;
  cols: number;
  rows: number;
  layout: Layout;
  bg: CanvasBg;
  /** Ідентифікатори кольорів по рядках, довжина cols × rows. */
  cells: number[];
  /** Палички: займають кілька клітинок, у кожній з яких записано колір палички. */
  sticks?: Stick[];
  progress: Progress;
  updatedAt: number;
}

export interface Settings {
  onlyStock: boolean;
  panelLeft: boolean;
  paletteOnlyStock?: boolean;
}

/** Службові дані для синхронізації між пристроями. */
export interface SyncMeta {
  /** Видалені схеми: id → час видалення. */
  deleted: Record<string, number>;
  /** Видалені кольори палітри: «виробник|код» → час видалення. */
  paletteDeleted: Record<string, number>;
  /** Коли палітру востаннє змінено на цьому пристрої (або прийнято з Диска). */
  paletteUpdatedAt: number;
}

export interface AppState {
  palette: BeadColor[];
  schemes: Scheme[];
  settings: Settings;
  sync: SyncMeta;
}

/** Формат файлу .gerdan.json для перенесення між пристроями. */
export interface GerdanFile {
  format: 'gerdan/1';
  exportedAt: string;
  palette: BeadColor[];
  schemes: Scheme[];
}
