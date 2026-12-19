import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createStarterBusinessCatalog,
  slugifyCatalogName,
  type BusinessCatalogSnapshot,
  type CatalogCategory,
  type CatalogProduct,
  type StockStatus,
} from '../../src/lib/businessCatalog';
import type { SupportedCurrencyCode } from '../../src/lib/geoCurrency';

interface CatalogStoreData {
  version: 1;
  tenants: Record<string, BusinessCatalogSnapshot>;
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), '.data', 'business-catalog.json');
const MAX_TENANTS = 300;
const MAX_CATEGORIES = 60;
const MAX_PRODUCTS = 300;

let storeFilePath = DEFAULT_STORE_PATH;
let cachedStore: CatalogStoreData | null = null;
let lastCatalogMtimeMs = 0;
const skuIndexCache = new Map<string, Map<string, CatalogProduct>>();

export function setBusinessCatalogStorePathForTests(customPath: string | null): void {
  storeFilePath = customPath || DEFAULT_STORE_PATH;
  cachedStore = null;
  lastCatalogMtimeMs = 0;
  skuIndexCache.clear();
}

function createEmptyStore(): CatalogStoreData {
  return { version: 1, tenants: {} };
}

function rebuildSkuIndex(tenantKey: string, snapshot: BusinessCatalogSnapshot): void {
  const map = new Map<string, CatalogProduct>();
  for (const p of snapshot.products) {
    if (p.sku) map.set(p.sku.toUpperCase(), p);
  }
  skuIndexCache.set(tenantKey, map);
}

function loadStore(): CatalogStoreData {
  try {
    if (fs.existsSync(storeFilePath)) {
      const stat = fs.statSync(storeFilePath);
      if (cachedStore && stat.mtimeMs === lastCatalogMtimeMs) {
        return cachedStore;
      }
      const raw = fs.readFileSync(storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<CatalogStoreData>;
      if (parsed && typeof parsed === 'object' && parsed.version === 1 && parsed.tenants) {
        cachedStore = { version: 1, tenants: parsed.tenants };
        lastCatalogMtimeMs = stat.mtimeMs;
        skuIndexCache.clear();
        return cachedStore;
      }
    }
  } catch {
    // Non-fatal fallback
  }
  if (!cachedStore) cachedStore = createEmptyStore();
  return cachedStore;
}

function saveStore(store: CatalogStoreData): void {
  try {
    const dir = path.dirname(storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${storeFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, storeFilePath);
    skuIndexCache.clear();
    try {
      lastCatalogMtimeMs = fs.statSync(storeFilePath).mtimeMs;
    } catch {
      lastCatalogMtimeMs = Date.now();
    }
  } catch {
    // Non-fatal in read-only containers
  }
}

export function getCatalogProductBySku(rawTenantKey: string, sku: string): CatalogProduct | null {
  const store = loadStore();
  const key = sanitizeTenantKey(rawTenantKey);
  const existing = store.tenants[key];
  if (!existing) return null;
  let index = skuIndexCache.get(key);
  if (!index) {
    rebuildSkuIndex(key, existing);
    index = skuIndexCache.get(key);
  }
  const hit = index?.get(sku.trim().toUpperCase());
  return hit ? { ...hit } : null;
}

function sanitizeTenantKey(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 120) || 'default';
}

function ensureTenant(store: CatalogStoreData, rawKey: string): BusinessCatalogSnapshot {
  const key = sanitizeTenantKey(rawKey);
  if (!store.tenants[key]) {
    const keys = Object.keys(store.tenants);
    if (keys.length >= MAX_TENANTS) {
      keys.sort((a, b) => (store.tenants[a]?.updatedAt || '').localeCompare(store.tenants[b]?.updatedAt || ''));
      if (keys[0]) delete store.tenants[keys[0]];
    }
    store.tenants[key] = {
      categories: [],
      products: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return store.tenants[key];
}

export function getBusinessCatalog(rawTenantKey: string): BusinessCatalogSnapshot {
  const store = loadStore();
  const key = sanitizeTenantKey(rawTenantKey);
  const existing = store.tenants[key];
  if (!existing) {
    return { categories: [], products: [], updatedAt: new Date().toISOString() };
  }
  return {
    categories: existing.categories.map((c) => ({ ...c })),
    products: existing.products.map((p) => ({ ...p })),
    updatedAt: existing.updatedAt,
  };
}

export function seedStarterCatalogIfEmpty(
  rawTenantKey: string,
  defaultCurrency: SupportedCurrencyCode = 'INR'
): BusinessCatalogSnapshot {
  const store = loadStore();
  const key = sanitizeTenantKey(rawTenantKey);
  const current = store.tenants[key];
  if (current && (current.categories.length > 0 || current.products.length > 0)) {
    return getBusinessCatalog(rawTenantKey);
  }
  const starter = createStarterBusinessCatalog(defaultCurrency);
  store.tenants[key] = starter;
  saveStore(store);
  return getBusinessCatalog(rawTenantKey);
}

export function upsertCatalogCategory(
  rawTenantKey: string,
  input: {
    id?: string;
    name: string;
    description?: string;
    aliases?: string[];
  }
): CatalogCategory {
  const store = loadStore();
  const catalog = ensureTenant(store, rawTenantKey);
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) throw new Error('Category name is required.');

  const slug = slugifyCatalogName(cleanName);
  const existingIdx = catalog.categories.findIndex(
    (c) => (input.id && c.id === input.id) || c.slug === slug
  );

  const category: CatalogCategory = {
    id: existingIdx >= 0 ? catalog.categories[existingIdx].id : input.id || `cat-${slug}-${crypto.randomBytes(2).toString('hex')}`,
    name: cleanName,
    slug,
    description: input.description?.trim().slice(0, 180) || undefined,
    aliases: Array.isArray(input.aliases)
      ? [...new Set(input.aliases.map((a) => a.trim().toLowerCase()).filter(Boolean))].slice(0, 12)
      : undefined,
  };

  if (existingIdx >= 0) {
    catalog.categories[existingIdx] = category;
    // Sync categoryName across matching products
    for (const p of catalog.products) {
      if (p.categoryId === category.id) p.categoryName = category.name;
    }
  } else {
    if (catalog.categories.length >= MAX_CATEGORIES) {
      throw new Error(`Maximum of ${MAX_CATEGORIES} categories reached.`);
    }
    catalog.categories.push(category);
  }

  catalog.updatedAt = new Date().toISOString();
  saveStore(store);
  return { ...category };
}

export function deleteCatalogCategory(rawTenantKey: string, categoryId: string): boolean {
  const store = loadStore();
  const catalog = ensureTenant(store, rawTenantKey);
  const idx = catalog.categories.findIndex((c) => c.id === categoryId);
  if (idx < 0) return false;
  catalog.categories.splice(idx, 1);
  catalog.updatedAt = new Date().toISOString();
  saveStore(store);
  return true;
}

export function upsertCatalogProduct(
  rawTenantKey: string,
  input: {
    id?: string;
    name: string;
    categoryName?: string;
    categoryId?: string;
    price: number;
    currency: SupportedCurrencyCode;
    unit?: string;
    sku?: string;
    stockStatus?: StockStatus;
    description?: string;
    tags?: string[];
    variants?: string[];
    highlights?: string[];
  }
): CatalogProduct {
  const store = loadStore();
  const catalog = ensureTenant(store, rawTenantKey);
  const cleanName = input.name.trim().slice(0, 90);
  if (!cleanName) throw new Error('Product name is required.');
  const price = Number(input.price);
  if (!Number.isFinite(price) || price < 0) throw new Error('Valid non-negative price is required.');

  // Resolve or auto-create category
  let category: CatalogCategory | undefined;
  if (input.categoryId) {
    category = catalog.categories.find((c) => c.id === input.categoryId);
  }
  const catName = (input.categoryName || category?.name || 'General').trim().slice(0, 60);
  if (!category) {
    const slug = slugifyCatalogName(catName);
    category = catalog.categories.find((c) => c.slug === slug);
    if (!category) {
      category = {
        id: `cat-${slug}-${crypto.randomBytes(2).toString('hex')}`,
        name: catName,
        slug,
      };
      if (catalog.categories.length < MAX_CATEGORIES) {
        catalog.categories.push(category);
      }
    }
  }

  const now = new Date().toISOString();
  const existingIdx = input.id
    ? catalog.products.findIndex((p) => p.id === input.id)
    : catalog.products.findIndex(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase() && p.categoryId === category!.id
      );

  const product: CatalogProduct = {
    id:
      existingIdx >= 0
        ? catalog.products[existingIdx].id
        : input.id || `prod-${slugifyCatalogName(cleanName).slice(0, 24)}-${crypto.randomBytes(3).toString('hex')}`,
    name: cleanName,
    categoryId: category.id,
    categoryName: category.name,
    price: Math.round(price * 100) / 100,
    currency: input.currency || 'INR',
    unit: input.unit?.trim().slice(0, 32) || undefined,
    sku: input.sku?.trim().toUpperCase().slice(0, 32) || undefined,
    stockStatus:
      input.stockStatus === 'low_stock' || input.stockStatus === 'out_of_stock'
        ? input.stockStatus
        : 'in_stock',
    description: input.description?.trim().slice(0, 280) || undefined,
    tags: Array.isArray(input.tags)
      ? [...new Set(input.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 12)
      : [],
    variants: Array.isArray(input.variants)
      ? [...new Set(input.variants.map((v) => v.trim()).filter(Boolean))].slice(0, 10)
      : undefined,
    highlights: Array.isArray(input.highlights)
      ? [...new Set(input.highlights.map((h) => h.trim()).filter(Boolean))].slice(0, 6)
      : undefined,
    createdAt: existingIdx >= 0 ? catalog.products[existingIdx].createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    catalog.products[existingIdx] = product;
  } else {
    if (catalog.products.length >= MAX_PRODUCTS) {
      throw new Error(`Maximum of ${MAX_PRODUCTS} products reached.`);
    }
    catalog.products.unshift(product);
  }

  catalog.updatedAt = now;
  saveStore(store);
  return { ...product };
}

export function deleteCatalogProduct(rawTenantKey: string, productId: string): boolean {
  const store = loadStore();
  const catalog = ensureTenant(store, rawTenantKey);
  const idx = catalog.products.findIndex((p) => p.id === productId);
  if (idx < 0) return false;
  catalog.products.splice(idx, 1);
  catalog.updatedAt = new Date().toISOString();
  saveStore(store);
  return true;
}

export function clearTenantCatalog(rawTenantKey: string): void {
  const store = loadStore();
  const key = sanitizeTenantKey(rawTenantKey);
  delete store.tenants[key];
  saveStore(store);
}
