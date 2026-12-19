// Збереження даних у localStorage браузера. Синхронізація з Google Диском — у drive.ts і sync.ts.
import { DEFAULT_PALETTE, normalizeFinish, seedSchemes } from './data';
import type { AppState, BeadColor, GerdanFile, Scheme, Settings, SyncMeta } from './types';

const KEY = 'gerdan:v1';
export const FILE_FORMAT = 'gerdan/1';

const DEFAULT_SETTINGS: Settings = { onlyStock: true, panelLeft: false };
const emptyMeta = (): SyncMeta => ({ deleted: {}, paletteDeleted: {}, paletteUpdatedAt: 0 });

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<AppState>;
      if (Array.isArray(data.palette) && Array.isArray(data.schemes)) {
        const palette = data.palette.map((p) => ({ ...p, finish: normalizeFinish(p.finish) }));
        return { palette, schemes: data.schemes, settings: { ...DEFAULT_SETTINGS, ...data.settings }, sync: { ...emptyMeta(), ...data.sync } };
      }
    }
  } catch (err) {
    console.warn('Не вдалося прочитати збережені дані', err);
  }
  return { palette: clone(DEFAULT_PALETTE), schemes: seedSchemes(), settings: { ...DEFAULT_SETTINGS }, sync: emptyMeta() };
}

export function saveState(state: AppState): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ palette: state.palette, schemes: state.schemes, settings: state.settings, sync: state.sync }));
    return true;
  } catch (err) {
    console.error('Не вдалося зберегти', err);
    return false;
  }
}

export function newId(): string {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** Файл для перенесення між пристроями: схеми разом із потрібними кольорами. */
export function exportFile(schemes: Scheme[], palette: BeadColor[]): GerdanFile {
  const used = new Set<number>();
  schemes.forEach((s) => s.cells.forEach((v) => v && used.add(v)));
  return {
    format: FILE_FORMAT,
    exportedAt: new Date().toISOString(),
    palette: palette.filter((p) => used.has(p.id)),
    schemes,
  };
}

function isGerdanFile(data: unknown): data is GerdanFile {
  const d = data as Partial<GerdanFile> | null;
  return !!d && d.format === FILE_FORMAT && Array.isArray(d.schemes);
}

/** Імпорт: кольори зіставляються за виробником і кодом, нові — додаються. Повертає кількість схем. */
export function importFile(data: unknown, state: AppState): number {
  if (!isGerdanFile(data)) throw new Error('Це не файл Gerdan');
  const idMap: Record<number, number> = {};
  let nextId = Math.max(0, ...state.palette.map((p) => p.id)) + 1;
  (data.palette || []).forEach((p) => {
    const same = state.palette.find((q) => q.brand === p.brand && q.code === p.code);
    if (same) idMap[p.id] = same.id;
    else {
      const np: BeadColor = { ...p, id: nextId++, finish: normalizeFinish(p.finish), qty: p.qty || 0 };
      state.palette.push(np);
      idMap[p.id] = np.id;
    }
  });
  const added: Scheme[] = data.schemes.map((s) => ({
    ...s,
    id: newId(),
    cells: s.cells.map((v) => (v ? (idMap[v] ?? 0) : 0)),
    progress: s.progress || { row: 0, done: [] },
    updatedAt: Date.now(),
  }));
  state.schemes.unshift(...added);
  return added.length;
}
