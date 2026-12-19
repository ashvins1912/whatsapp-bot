import { useState, type FormEvent } from 'react';
import { Package, Plus, Sparkles, Tag, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import {
  formatCatalogPrice,
  type BusinessCatalogSnapshot,
  type StockStatus,
} from '../lib/businessCatalog';
import type { SupportedCurrencyCode } from '../lib/geoCurrency';

interface BusinessCatalogPanelProps {
  catalog: BusinessCatalogSnapshot | null;
  currency: SupportedCurrencyCode;
  onCatalogChange: (next: BusinessCatalogSnapshot) => void;
  onQuickPrompt: (text: string) => void;
}

export function BusinessCatalogPanel({
  catalog,
  currency,
  onCatalogChange,
  onQuickPrompt,
}: BusinessCatalogPanelProps) {
  const [tab, setTab] = useState<'products' | 'categories'>('products');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Category form
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catAliases, setCatAliases] = useState('');

  // Product form
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodUnit, setProdUnit] = useState('');
  const [prodStock, setProdStock] = useState<StockStatus>('in_stock');
  const [prodDesc, setProdDesc] = useState('');
  const [prodTags, setProdTags] = useState('');
  const [prodVariants, setProdVariants] = useState('');

  const categories = catalog?.categories || [];
  const products = catalog?.products || [];

  async function handleSeedStarter() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await api.seedBusinessCatalog(currency);
      onCatalogChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sample catalog.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddCategory(e: FormEvent) {
    e.preventDefault();
    const clean = catName.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.saveCatalogCategory({
        name: clean,
        description: catDesc.trim() || undefined,
        aliases: catAliases
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      onCatalogChange(res.catalog);
      setCatName('');
      setCatDesc('');
      setCatAliases('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add category.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCategory(id: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.deleteCatalogCategory(id);
      onCatalogChange(res.catalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete category.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddProduct(e: FormEvent) {
    e.preventDefault();
    const clean = prodName.trim();
    const numericPrice = Number(prodPrice);
    if (!clean || !Number.isFinite(numericPrice) || numericPrice < 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.saveCatalogProduct({
        name: clean,
        categoryName: prodCategory.trim() || categories[0]?.name || 'General',
        price: numericPrice,
        currency,
        sku: prodSku.trim() || undefined,
        unit: prodUnit.trim() || undefined,
        stockStatus: prodStock,
        description: prodDesc.trim() || undefined,
        tags: prodTags
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        variants: prodVariants
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      onCatalogChange(res.catalog);
      setProdName('');
      setProdPrice('');
      setProdSku('');
      setProdUnit('');
      setProdDesc('');
      setProdTags('');
      setProdVariants('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add product.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteProduct(id: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.deleteCatalogProduct(id);
      onCatalogChange(res.catalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete product.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      data-testid="business-catalog-panel"
      className="px-4 pb-4 pt-3 sm:px-6 sm:pb-5 border-t border-slate-200 bg-slate-50/70 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 className="text-xs font-semibold text-slate-900">
            Business Catalog · Products &amp; Categories
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Customers can find items by name, typos, Hinglish synonyms, SKU, or budget — or ask to check Google updates.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {products.length === 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSeedStarter()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Load sample catalog
            </button>
          )}
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setTab('products')}
              className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'products' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Package className="h-3.5 w-3.5" aria-hidden="true" />
              Products ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('categories')}
              className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'categories' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Tag className="h-3.5 w-3.5" aria-hidden="true" />
              Categories ({categories.length})
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {tab === 'categories' ? (
        <div className="space-y-3">
          <form onSubmit={handleAddCategory} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Category name (e.g. Footwear)"
              maxLength={60}
              required
              className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <input
              type="text"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="Short description (optional)"
              maxLength={140}
              className="sm:col-span-4 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <input
              type="text"
              value={catAliases}
              onChange={(e) => setCatAliases(e.target.value)}
              placeholder="Synonyms (e.g. shoes, joote)"
              maxLength={120}
              className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={saving || !catName.trim()}
              className="sm:col-span-2 min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </form>

          {categories.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              No categories yet. Add one above or click &ldquo;Load sample catalog&rdquo;.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {categories.map((cat) => {
                const count = products.filter((p) => p.categoryId === cat.id).length;
                return (
                  <div
                    key={cat.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onQuickPrompt(`Show ${cat.name} products`)}
                        className="text-xs font-semibold text-slate-900 hover:text-emerald-700 text-left cursor-pointer"
                      >
                        {cat.name}{' '}
                        <span className="font-normal text-slate-400">({count})</span>
                      </button>
                      {cat.description && (
                        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{cat.description}</p>
                      )}
                      {cat.aliases && cat.aliases.length > 0 && (
                        <p className="text-[10px] text-slate-400 mt-1 truncate">
                          Also matches: {cat.aliases.slice(0, 5).join(', ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCategory(cat.id)}
                      aria-label={`Delete category ${cat.name}`}
                      className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <form onSubmit={handleAddProduct} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="Product name *"
                maxLength={90}
                required
                className="sm:col-span-4 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                list="catalog-category-suggestions"
                value={prodCategory}
                onChange={(e) => setProdCategory(e.target.value)}
                placeholder="Category (e.g. Electronics)"
                maxLength={60}
                className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <datalist id="catalog-category-suggestions">
                {categories.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
              <input
                type="number"
                min="0"
                step="0.01"
                value={prodPrice}
                onChange={(e) => setProdPrice(e.target.value)}
                placeholder={`Price (${currency}) *`}
                required
                className="sm:col-span-2 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <select
                value={prodStock}
                onChange={(e) => setProdStock(e.target.value as StockStatus)}
                aria-label="Stock status"
                className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="in_stock">In stock</option>
                <option value="low_stock">Low stock</option>
                <option value="out_of_stock">Out of stock</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={prodSku}
                onChange={(e) => setProdSku(e.target.value)}
                placeholder="SKU (optional)"
                maxLength={32}
                className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                value={prodUnit}
                onChange={(e) => setProdUnit(e.target.value)}
                placeholder="Unit (e.g. 250g)"
                maxLength={32}
                className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                value={prodTags}
                onChange={(e) => setProdTags(e.target.value)}
                placeholder="Search tags (comma-separated)"
                maxLength={140}
                className="sm:col-span-3 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                value={prodVariants}
                onChange={(e) => setProdVariants(e.target.value)}
                placeholder="Variants (e.g. Black, White)"
                maxLength={120}
                className="sm:col-span-3 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                disabled={saving || !prodName.trim() || prodPrice === ''}
                className="sm:col-span-2 min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add item
              </button>
            </div>
            <input
              type="text"
              value={prodDesc}
              onChange={(e) => setProdDesc(e.target.value)}
              placeholder="Short description shown to customers (optional)"
              maxLength={240}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </form>

          {products.length === 0 ? (
            <p className="text-xs text-slate-500 py-1">
              No products added yet. Add one above, click &ldquo;Load sample catalog&rdquo;, or type{' '}
              <span className="font-medium text-slate-700">add product Earbuds category Electronics price 1499</span>{' '}
              right inside the chat!
            </p>
          ) : (
            <div className="max-h-[240px] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-0.5">
              {products.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onQuickPrompt(p.name)}
                        className="text-xs font-semibold text-slate-900 hover:text-emerald-700 text-left cursor-pointer"
                      >
                        {p.name}
                      </button>
                      <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                        {formatCatalogPrice(p.price, p.currency)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {p.categoryName}
                      {p.sku ? ` · ${p.sku}` : ''}
                      {' · '}
                      <span
                        className={
                          p.stockStatus === 'out_of_stock'
                            ? 'text-rose-600'
                            : p.stockStatus === 'low_stock'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }
                      >
                        {p.stockStatus === 'out_of_stock'
                          ? 'Out of stock'
                          : p.stockStatus === 'low_stock'
                            ? 'Low stock'
                            : 'In stock'}
                      </span>
                    </p>
                    {p.description && (
                      <p className="text-[11px] text-slate-500 line-clamp-1">{p.description}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteProduct(p.id)}
                    aria-label={`Delete product ${p.name}`}
                    className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
