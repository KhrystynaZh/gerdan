// Збереження даних. Зараз — localStorage браузера.
// Синхронізацію з Google Диском планується додати як ще одного провайдера
// з тим самим форматом (див. README → «Google Диск»).
import { DEFAULT_PALETTE, seedSchemes } from './data.js';

const KEY = 'gerdan:v1';
export const FILE_FORMAT = 'gerdan/1';

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (Array.isArray(data.palette) && Array.isArray(data.schemes)) {
        return { settings: {}, ...data };
      }
    }
  } catch (err) {
    console.warn('Не вдалося прочитати збережені дані', err);
  }
  return { palette: clone(DEFAULT_PALETTE), schemes: seedSchemes(), settings: { onlyStock: true, panelLeft: false } };
}

export function saveState(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ palette: state.palette, schemes: state.schemes, settings: state.settings }));
    return true;
  } catch (err) {
    console.error('Не вдалося зберегти', err);
    return false;
  }
}

export function newId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Файл для перенесення між пристроями: схеми разом із потрібними кольорами.
export function exportFile(schemes, palette) {
  const used = new Set();
  schemes.forEach((s) => s.cells.forEach((v) => v && used.add(v)));
  return {
    format: FILE_FORMAT,
    exportedAt: new Date().toISOString(),
    palette: palette.filter((p) => used.has(p.id)),
    schemes,
  };
}

// Імпорт: кольори зіставляються за виробником і кодом, нові — додаються.
export function importFile(data, state) {
  if (!data || data.format !== FILE_FORMAT || !Array.isArray(data.schemes)) {
    throw new Error('Це не файл Gerdan');
  }
  const idMap = {};
  let nextId = Math.max(0, ...state.palette.map((p) => p.id)) + 1;
  (data.palette || []).forEach((p) => {
    const same = state.palette.find((q) => q.brand === p.brand && q.code === p.code);
    if (same) idMap[p.id] = same.id;
    else {
      const np = { ...p, id: nextId++, qty: p.qty || 0 };
      state.palette.push(np);
      idMap[p.id] = np.id;
    }
  });
  const added = data.schemes.map((s) => ({
    ...s,
    id: newId(),
    cells: s.cells.map((v) => (v ? idMap[v] ?? 0 : 0)),
    progress: s.progress || { row: 0, done: [] },
    updatedAt: Date.now(),
  }));
  state.schemes.unshift(...added);
  return added.length;
}
