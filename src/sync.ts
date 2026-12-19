// Злиття даних між пристроями й відстеження локальних змін.
// Схеми зливаються поштучно (новіша перемагає), кольори палітри — за «виробник|код».
// Номери кольорів (id) на різних пристроях можуть відрізнятися, тому дані з Диска
// спершу переводяться в номери цього пристрою.
import { colorKey } from './catalog';
import type { AppState, BeadColor, Scheme, SyncMeta } from './types';

export const SYNC_FORMAT = 'gerdan-sync/1';
/** Скільки зберігати позначки про видалення. */
const TOMBSTONE_TTL = 180 * 24 * 3600 * 1000;

export interface SyncDoc extends SyncMeta {
  format: typeof SYNC_FORMAT;
  savedAt: number;
  palette: BeadColor[];
  schemes: Scheme[];
}

export interface MergeResult {
  doc: SyncDoc;
  /** Чи треба оновити дані на цьому пристрої. */
  localChanged: boolean;
  /** Чи треба записати результат на Диск. */
  remoteChanged: boolean;
}

const keyOf = (p: Pick<BeadColor, 'brand' | 'code' | 'shape' | 'length'>) => colorKey(p);

export function isSyncDoc(x: unknown): x is SyncDoc {
  const d = x as Partial<SyncDoc> | null;
  return !!d && d.format === SYNC_FORMAT && Array.isArray(d.palette) && Array.isArray(d.schemes);
}

export function docFromState(state: AppState): SyncDoc {
  return {
    format: SYNC_FORMAT,
    savedAt: Date.now(),
    palette: state.palette,
    schemes: state.schemes,
    deleted: { ...state.sync.deleted },
    paletteDeleted: { ...state.sync.paletteDeleted },
    paletteUpdatedAt: state.sync.paletteUpdatedAt,
  };
}

function mergeStamps(a: Record<string, number>, b: Record<string, number>, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const src of [a, b]) {
    for (const [k, t] of Object.entries(src)) {
      if (now - t < TOMBSTONE_TTL && !(out[k] >= t)) out[k] = t;
    }
  }
  return out;
}

/** Переводить кольори й схеми з Диска в номери кольорів цього пристрою. */
function remap(local: SyncDoc, remote: SyncDoc): SyncDoc {
  const localByKey = new Map(local.palette.map((p) => [keyOf(p), p]));
  const used = new Set(local.palette.map((p) => p.id));
  let next = Math.max(0, ...local.palette.map((p) => p.id), ...remote.palette.map((p) => p.id)) + 1;
  const idMap = new Map<number, number>();
  for (const rp of remote.palette) {
    const lp = localByKey.get(keyOf(rp));
    if (lp) idMap.set(rp.id, lp.id);
    else if (used.has(rp.id)) {
      idMap.set(rp.id, next);
      used.add(next++);
    } else {
      idMap.set(rp.id, rp.id);
      used.add(rp.id);
    }
  }
  return {
    ...remote,
    palette: remote.palette.map((p) => ({ ...p, id: idMap.get(p.id)! })),
    schemes: remote.schemes.map((s) => ({ ...s, cells: s.cells.map((v) => (v ? (idMap.get(v) ?? v) : 0)) })),
  };
}

/** Порівняння за змістом, без урахування порядку. */
function canon(d: SyncDoc): string {
  const sortObj = (o: Record<string, number>) => Object.keys(o).sort().map((k) => [k, o[k]]);
  return JSON.stringify([
    [...d.palette].sort((a, b) => a.id - b.id),
    [...d.schemes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    sortObj(d.deleted),
    sortObj(d.paletteDeleted),
    d.paletteUpdatedAt,
  ]);
}

export function merge(local: SyncDoc, remoteRaw: SyncDoc, now = Date.now()): MergeResult {
  const remote = remap(local, remoteRaw);

  // палітра
  const paletteDeleted = mergeStamps(local.paletteDeleted, remote.paletteDeleted, now);
  const remoteByKey = new Map(remote.palette.map((p) => [keyOf(p), p]));
  const localKeys = new Set(local.palette.map(keyOf));
  const remoteNewer = remote.paletteUpdatedAt > local.paletteUpdatedAt;
  // колір лишається, якщо його сторона змінювала палітру пізніше, ніж його видалили
  const survives = (key: string, sideUpdatedAt: number) => !(paletteDeleted[key] >= sideUpdatedAt);
  const palette: BeadColor[] = [];
  for (const lp of local.palette) {
    const key = keyOf(lp);
    const rp = remoteByKey.get(key);
    if (rp) palette.push(remoteNewer ? { ...rp, id: lp.id } : lp);
    else if (survives(key, local.paletteUpdatedAt)) palette.push(lp);
  }
  for (const rp of remote.palette) {
    const key = keyOf(rp);
    if (!localKeys.has(key) && survives(key, remote.paletteUpdatedAt)) palette.push(rp);
  }
  for (const p of palette) delete paletteDeleted[keyOf(p)];

  // схеми
  const deleted = mergeStamps(local.deleted, remote.deleted, now);
  const remoteById = new Map(remote.schemes.map((s) => [s.id, s]));
  const localIds = new Set(local.schemes.map((s) => s.id));
  const alive = (s: Scheme) => !(deleted[s.id] >= s.updatedAt);
  const schemes: Scheme[] = [];
  for (const ls of local.schemes) {
    const rs = remoteById.get(ls.id);
    const pick = rs && rs.updatedAt > ls.updatedAt ? rs : ls;
    if (alive(pick)) schemes.push(pick);
  }
  for (const rs of remote.schemes) if (!localIds.has(rs.id) && alive(rs)) schemes.push(rs);

  const doc: SyncDoc = {
    format: SYNC_FORMAT,
    savedAt: now,
    palette,
    schemes,
    deleted,
    paletteDeleted,
    paletteUpdatedAt: Math.max(local.paletteUpdatedAt, remote.paletteUpdatedAt),
  };
  const c = canon(doc);
  return { doc, localChanged: c !== canon(local), remoteChanged: c !== canon(remote) };
}

// ---------- відстеження змін на цьому пристрої ----------
// Порівнює стан із попереднім знімком: змінена схема отримує новий updatedAt
// (навіть якщо змінився лише прогрес плетіння), видалені схеми й кольори — позначку видалення.

interface Snapshot {
  schemes: Map<string, { json: string; updatedAt: number }>;
  palette: string;
  paletteKeys: Set<string>;
}
let snap: Snapshot | null = null;

const schemeJson = (s: Scheme) => JSON.stringify({ ...s, updatedAt: 0 });

export function resetTracker(state: AppState): void {
  snap = {
    schemes: new Map(state.schemes.map((s) => [s.id, { json: schemeJson(s), updatedAt: s.updatedAt }])),
    palette: JSON.stringify(state.palette),
    paletteKeys: new Set(state.palette.map(keyOf)),
  };
}

/** Повертає true, якщо з останнього разу щось змінилося. */
export function trackChanges(state: AppState, now = Date.now()): boolean {
  if (!snap) {
    resetTracker(state);
    return false;
  }
  let changed = false;
  const seen = new Set<string>();
  for (const s of state.schemes) {
    seen.add(s.id);
    const prev = snap.schemes.get(s.id);
    if (prev && prev.json === schemeJson(s) && prev.updatedAt === s.updatedAt) continue;
    changed = true;
    if (prev && prev.updatedAt === s.updatedAt) s.updatedAt = now;
  }
  for (const id of snap.schemes.keys()) {
    if (!seen.has(id)) {
      state.sync.deleted[id] = now;
      changed = true;
    }
  }
  const pal = JSON.stringify(state.palette);
  if (pal !== snap.palette) {
    changed = true;
    state.sync.paletteUpdatedAt = now;
    const keys = new Set(state.palette.map(keyOf));
    for (const k of snap.paletteKeys) if (!keys.has(k)) state.sync.paletteDeleted[k] = now;
    for (const k of keys) delete state.sync.paletteDeleted[k];
  }
  resetTracker(state);
  return changed;
}
