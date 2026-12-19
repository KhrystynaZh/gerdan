// Базовий каталог бісеру: public/data/catalog.json у форматі постачальника даних
// (nameUk, hexPrimary, hexCore, colorGroup) → записи у форматі застосунку.
import { normalizeFinish } from './data';
import type { BeadColor, CatalogEntry, CatalogRecord } from './types';

let entries: CatalogEntry[] = [];
let loading: Promise<CatalogEntry[]> | null = null;

const HEX = /^#[0-9a-f]{6}$/i;

export function normCode(x: string): string {
  return x.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^0+(?=\d)/, '');
}

export function catalogKey(brand: string, code: string): string {
  return `${brand.trim().toLowerCase()}|${normCode(code)}`;
}

/**
 * Ключ кольору для пошуку й синхронізації. Паличку з тим самим кодом, що й бісеринка,
 * (у Preciosa стеклярус має той самий номер кольору) треба відрізняти, тому для неї
 * до ключа додаються форма й довжина. Ключі бісеринок не змінилися.
 */
export function colorKey(c: Pick<BeadColor, 'brand' | 'code' | 'shape' | 'length'>): string {
  const base = catalogKey(c.brand, c.code);
  return c.shape === 'bugle' ? `${base}|bugle${c.length ?? 2}` : base;
}

function toEntry(r: CatalogRecord): CatalogEntry | null {
  if (!r.brand || !r.code || !HEX.test(r.hexPrimary)) return null;
  const bugle = r.shape === 'bugle';
  const length = bugle ? Math.max(2, Math.min(5, Math.round(r.lengthCells ?? 2))) : undefined;
  return {
    key: colorKey({ brand: r.brand, code: r.code, shape: bugle ? 'bugle' : undefined, length }),
    brand: r.brand,
    code: r.code,
    name: r.nameUk,
    finish: normalizeFinish(r.finish),
    hex: r.hexPrimary,
    hexCore: r.hexCore && HEX.test(r.hexCore) ? r.hexCore : undefined,
    group: r.colorGroup,
    ...(bugle ? { shape: 'bugle' as const, length } : {}),
  };
}

export function loadCatalog(): Promise<CatalogEntry[]> {
  loading ??= fetch(`${import.meta.env.BASE_URL}data/catalog.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : []))
    .then((data) => {
      const list = Array.isArray(data) ? (data as CatalogRecord[]) : [];
      entries = list.map(toEntry).filter((e): e is CatalogEntry => e !== null);
      return entries;
    })
    .catch((err) => {
      console.warn('Каталог не завантажено', err);
      return entries;
    });
  return loading;
}

export function catalog(): CatalogEntry[] {
  return entries;
}

export function findInCatalog(brand: string, code: string, shape?: BeadColor['shape'], length?: number): CatalogEntry | undefined {
  const key = colorKey({ brand, code, shape, length });
  return entries.find((e) => e.key === key);
}
