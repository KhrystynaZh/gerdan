// Базовий каталог бісеру: public/data/catalog.json у форматі постачальника даних
// (nameUk, hexPrimary, hexCore, colorGroup) → записи у форматі застосунку.
import { normalizeFinish } from './data';
import type { CatalogEntry, CatalogRecord } from './types';

let entries: CatalogEntry[] = [];
let loading: Promise<CatalogEntry[]> | null = null;

const HEX = /^#[0-9a-f]{6}$/i;

export function normCode(x: string): string {
  return x.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^0+(?=\d)/, '');
}

export function catalogKey(brand: string, code: string): string {
  return `${brand.trim().toLowerCase()}|${normCode(code)}`;
}

function toEntry(r: CatalogRecord): CatalogEntry | null {
  if (!r.brand || !r.code || !HEX.test(r.hexPrimary)) return null;
  return {
    key: catalogKey(r.brand, r.code),
    brand: r.brand,
    code: r.code,
    name: r.nameUk,
    finish: normalizeFinish(r.finish),
    hex: r.hexPrimary,
    hexCore: r.hexCore && HEX.test(r.hexCore) ? r.hexCore : undefined,
    group: r.colorGroup,
  };
}

export function loadCatalog(): Promise<CatalogEntry[]> {
  loading ??= fetch(`${import.meta.env.BASE_URL}data/catalog.json`)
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

export function findInCatalog(brand: string, code: string): CatalogEntry | undefined {
  const key = catalogKey(brand, code);
  return entries.find((e) => e.key === key);
}
