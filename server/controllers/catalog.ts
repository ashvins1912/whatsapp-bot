import express from 'express';
import { authMiddleware, type AuthedRequest } from '../runtime';
import {
  deleteCatalogCategory,
  deleteCatalogProduct,
  getBusinessCatalog,
  seedStarterCatalogIfEmpty,
  upsertCatalogCategory,
  upsertCatalogProduct,
} from '../services/businessCatalogStore';
import { matchProductsInCatalog, type StockStatus } from '../../src/lib/businessCatalog';
import { fetchGoogleProductInfo } from '../services/googleNews';
import type { SupportedCurrencyCode } from '../../src/lib/geoCurrency';

function tenantKeyForUser(userId: string): string {
  return `user:${userId}`;
}

export function registerCatalogRoutes(app: express.Express) {
  app.get('/api/catalog', authMiddleware, async (req: AuthedRequest, res) => {
    const catalog = getBusinessCatalog(tenantKeyForUser(req.user!.id));
    return res.json(catalog);
  });

  app.post('/api/catalog/seed', authMiddleware, async (req: AuthedRequest, res) => {
    const currency = (String(req.body?.currency || 'INR').toUpperCase() || 'INR') as SupportedCurrencyCode;
    const catalog = seedStarterCatalogIfEmpty(tenantKeyForUser(req.user!.id), currency);
    return res.json(catalog);
  });

  app.post('/api/catalog/categories', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Category name is required.' });
      const aliases = Array.isArray(req.body?.aliases)
        ? req.body.aliases.map((a: unknown) => String(a || ''))
        : typeof req.body?.aliases === 'string'
          ? req.body.aliases.split(/[,;]+/).map((a: string) => a.trim())
          : undefined;
      const category = upsertCatalogCategory(tenantKeyForUser(req.user!.id), {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        aliases,
      });
      return res.json({
        category,
        catalog: getBusinessCatalog(tenantKeyForUser(req.user!.id)),
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save category.' });
    }
  });

  app.delete('/api/catalog/categories/:id', authMiddleware, async (req: AuthedRequest, res) => {
    const removed = deleteCatalogCategory(tenantKeyForUser(req.user!.id), String(req.params.id || ''));
    if (!removed) return res.status(404).json({ error: 'Category not found.' });
    return res.json({
      deleted: true,
      catalog: getBusinessCatalog(tenantKeyForUser(req.user!.id)),
    });
  });

  app.post('/api/catalog/products', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Product name is required.' });
      const price = Number(req.body?.price ?? 0);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Price must be a valid non-negative number.' });
      }
      const tags = Array.isArray(req.body?.tags)
        ? req.body.tags.map((t: unknown) => String(t || ''))
        : typeof req.body?.tags === 'string'
          ? req.body.tags.split(/[,;]+/).map((t: string) => t.trim())
          : [];
      const variants = Array.isArray(req.body?.variants)
        ? req.body.variants.map((v: unknown) => String(v || ''))
        : typeof req.body?.variants === 'string'
          ? req.body.variants.split(/[,;]+/).map((v: string) => v.trim())
          : undefined;
      const rawStock = String(req.body?.stockStatus || 'in_stock');
      const stockStatus: StockStatus =
        rawStock === 'low_stock' || rawStock === 'out_of_stock' ? rawStock : 'in_stock';
      const product = upsertCatalogProduct(tenantKeyForUser(req.user!.id), {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name,
        categoryId: typeof req.body?.categoryId === 'string' ? req.body.categoryId : undefined,
        categoryName: typeof req.body?.categoryName === 'string' ? req.body.categoryName : undefined,
        price,
        currency: (String(req.body?.currency || 'INR').toUpperCase() || 'INR') as SupportedCurrencyCode,
        unit: typeof req.body?.unit === 'string' ? req.body.unit : undefined,
        sku: typeof req.body?.sku === 'string' ? req.body.sku : undefined,
        stockStatus,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        tags,
        variants,
      });
      return res.json({
        product,
        catalog: getBusinessCatalog(tenantKeyForUser(req.user!.id)),
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save product.' });
    }
  });

  app.delete('/api/catalog/products/:id', authMiddleware, async (req: AuthedRequest, res) => {
    const removed = deleteCatalogProduct(tenantKeyForUser(req.user!.id), String(req.params.id || ''));
    if (!removed) return res.status(404).json({ error: 'Product not found.' });
    return res.json({
      deleted: true,
      catalog: getBusinessCatalog(tenantKeyForUser(req.user!.id)),
    });
  });

  app.post('/api/catalog/match', authMiddleware, async (req: AuthedRequest, res) => {
    const query = String(req.body?.query || '').trim().slice(0, 200);
    if (!query) return res.json({ matches: [] });
    const catalog = getBusinessCatalog(tenantKeyForUser(req.user!.id));
    const matches = matchProductsInCatalog(query, catalog, { limit: 6 });
    return res.json({ matches });
  });

  app.post('/api/catalog/google-fetch', authMiddleware, async (req: AuthedRequest, res) => {
    const query = String(req.body?.query || '').trim().slice(0, 80);
    if (!query) return res.status(400).json({ error: 'Search query is required.' });
    const items = await fetchGoogleProductInfo({ query, maxItems: 3 });
    return res.json({ query, items });
  });
}
