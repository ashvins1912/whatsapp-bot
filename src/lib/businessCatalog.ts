import type { ConversationalQuickReply } from './conversationalAssistant';
import type { SupportedCurrencyCode } from './geoCurrency';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface CatalogCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  aliases?: string[];
}

export interface CatalogProduct {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  price: number;
  currency: SupportedCurrencyCode;
  unit?: string;
  sku?: string;
  stockStatus: StockStatus;
  description?: string;
  tags: string[];
  variants?: string[];
  highlights?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BusinessCatalogSnapshot {
  categories: CatalogCategory[];
  products: CatalogProduct[];
  updatedAt: string;
}

export type ProductMatchMethod =
  | 'sku'
  | 'exact'
  | 'pattern'
  | 'fuzzy_typo'
  | 'category'
  | 'price_filter'
  | 'tag';

export interface ProductMatchResult {
  product: CatalogProduct;
  score: number; // 0..1
  matchedBy: ProductMatchMethod;
  evidence: string;
}

export type BusinessSellerIntentKind =
  | 'add_product'
  | 'list_categories'
  | 'list_products'
  | 'browse_category'
  | 'google_product_fetch'
  | 'product_search'
  | 'price_check';

export interface ParsedAddProductCommand {
  name: string;
  categoryName: string;
  price: number;
  currency: SupportedCurrencyCode;
  unit?: string;
  sku?: string;
  stockStatus: StockStatus;
  description?: string;
  tags: string[];
  variants?: string[];
}

export interface BusinessProductIntent {
  kind: BusinessSellerIntentKind | null;
  query: string;
  categoryHint: string | null;
  maxPrice: number | null;
  minPrice: number | null;
  onlyInStock: boolean;
  googleQuery: string | null;
  addCommand: ParsedAddProductCommand | null;
}

export interface GoogleProductNewsItem {
  title: string;
  link: string;
  source: string;
  pubDate?: string;
}

const CURRENCY_SYMBOL: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'AED ',
  SAR: 'SAR ',
  SGD: 'S$',
  JPY: '¥',
  BRL: 'R$',
  MXN: 'MX$',
  IDR: 'Rp ',
  CAD: 'C$',
  AUD: 'A$',
};

export function formatCatalogPrice(price: number, currency: SupportedCurrencyCode): string {
  const sym = CURRENCY_SYMBOL[currency] || `${currency} `;
  const formatted = Number.isInteger(price)
    ? price.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US')
    : price.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
  return `${sym}${formatted}`;
}

export function slugifyCatalogName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'general';
}

export function createStarterBusinessCatalog(
  defaultCurrency: SupportedCurrencyCode = 'INR'
): BusinessCatalogSnapshot {
  const now = new Date().toISOString();
  const isInr = defaultCurrency === 'INR';
  const scale = isInr ? 1 : 0.015;
  const price = (inr: number) => (isInr ? inr : Math.max(2, Math.round(inr * scale)));

  const categories: CatalogCategory[] = [
    {
      id: 'cat-electronics',
      name: 'Electronics',
      slug: 'electronics',
      description: 'Audio, smart wearables, and mobile accessories',
      aliases: ['gadgets', 'tech', 'audio', 'earphone', 'earbuds', 'smartwatch'],
    },
    {
      id: 'cat-fashion',
      name: 'Clothing & Fashion',
      slug: 'clothing-fashion',
      description: 'Everyday wear, ethnic kurtas, and footwear',
      aliases: ['clothes', 'clothing', 'fashion', 'kapde', 'apparel', 'wear', 'kurta', 'shoes', 'joote'],
    },
    {
      id: 'cat-grocery',
      name: 'Grocery & Gourmet',
      slug: 'grocery-gourmet',
      description: 'Tea, coffee, spices, and pantry essentials',
      aliases: ['grocery', 'food', 'chai', 'tea', 'coffee', 'organic', 'snacks', 'kirana', 'ration'],
    },
    {
      id: 'cat-home',
      name: 'Home & Living',
      slug: 'home-living',
      description: 'Bottles, desk lamps, and daily essentials',
      aliases: ['home', 'living', 'kitchen', 'bottle', 'decor', 'lamp', 'ghar'],
    },
  ];

  const products: CatalogProduct[] = [
    {
      id: 'prod-earbuds-x2',
      name: 'SoundWave Wireless Earbuds X2',
      categoryId: 'cat-electronics',
      categoryName: 'Electronics',
      price: price(1499),
      currency: defaultCurrency,
      sku: 'SW-EB-X2',
      stockStatus: 'in_stock',
      description: 'Active noise cancellation, 30-hour battery life, and fast USB-C charging.',
      tags: ['earbuds', 'wireless', 'bluetooth', 'anc', 'headphones', 'audio', 'mic'],
      variants: ['Matte Black', 'Pearl White'],
      highlights: ['30h playback', 'IPX5 splash resistant', '1-year warranty'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-watch-pro',
      name: 'PulseFit Smart Watch Pro',
      categoryId: 'cat-electronics',
      categoryName: 'Electronics',
      price: price(2799),
      currency: defaultCurrency,
      sku: 'PF-SW-01',
      stockStatus: 'in_stock',
      description: 'AMOLED display, Bluetooth calling, heart-rate and SpO2 tracking.',
      tags: ['smartwatch', 'watch', 'fitness', 'tracker', 'calling', 'amoled', 'ghadi'],
      variants: ['Midnight Black', 'Forest Green'],
      highlights: ['7-day battery', '1.85" AMOLED', '100+ sports modes'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-kurta-cotton',
      name: 'Jaipur Handblock Cotton Kurta',
      categoryId: 'cat-fashion',
      categoryName: 'Clothing & Fashion',
      price: price(899),
      currency: defaultCurrency,
      sku: 'JP-KT-89',
      stockStatus: 'in_stock',
      description: 'Breathable 100% pure cotton kurta with traditional handblock print.',
      tags: ['kurta', 'cotton', 'ethnic', 'kapde', 'clothing', 'festive', 'shirt', 'wear'],
      variants: ['S', 'M', 'L', 'XL'],
      highlights: ['100% pure cotton', 'Color-fast print', 'Free size exchange'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-sneakers-air',
      name: 'StrideLite Running Sneakers',
      categoryId: 'cat-fashion',
      categoryName: 'Clothing & Fashion',
      price: price(1899),
      currency: defaultCurrency,
      sku: 'SL-SN-42',
      stockStatus: 'low_stock',
      description: 'Lightweight cushioned sole built for daily walks and gym workouts.',
      tags: ['shoes', 'sneakers', 'running', 'footwear', 'joote', 'joota', 'sports'],
      variants: ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
      highlights: ['Memory foam insole', 'Breathable mesh', 'Anti-slip grip'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-chai-assam',
      name: 'Assam Masala Chai Gold',
      categoryId: 'cat-grocery',
      categoryName: 'Grocery & Gourmet',
      price: price(240),
      currency: defaultCurrency,
      unit: '250g pack',
      sku: 'AS-CH-250',
      stockStatus: 'in_stock',
      description: 'Strong CTC Assam tea blended with real cardamom, ginger, and clove.',
      tags: ['chai', 'tea', 'masala', 'assam', 'grocery', 'patti', 'beverage', 'organic'],
      variants: ['250g', '500g', '1kg'],
      highlights: ['Real whole spices', 'No artificial flavor', 'Fresh batch'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-flask-steel',
      name: 'ThermoShield Steel Bottle 1L',
      categoryId: 'cat-home',
      categoryName: 'Home & Living',
      price: price(649),
      currency: defaultCurrency,
      unit: '1 Litre',
      sku: 'TS-BT-1L',
      stockStatus: 'in_stock',
      description: 'Double-wall insulated stainless steel bottle — keeps drinks cold 24h or hot 12h.',
      tags: ['bottle', 'flask', 'steel', 'thermos', 'water', 'insulated', 'home', 'office'],
      variants: ['Silver', 'Ocean Blue', 'Matte Black'],
      highlights: ['BPA-free 304 steel', 'Leak-proof cap', '24h cold / 12h hot'],
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { categories, products, updatedAt: now };
}

// Hinglish & everyday buyer synonyms to broaden recall without false positives
const BUYER_SYNONYMS: Record<string, string[]> = {
  earbud: ['earbuds', 'earphone', 'earphones', 'airpods', 'buds', 'tws', 'headphone', 'headphones', 'audio'],
  earbuds: ['earbud', 'earphone', 'earphones', 'airpods', 'buds', 'tws', 'headphone', 'headphones'],
  phone: ['mobile', 'smartphone', 'iphone', 'android', 'cell'],
  mobile: ['phone', 'smartphone', 'iphone', 'android'],
  watch: ['smartwatch', 'ghadi', 'tracker', 'band'],
  ghadi: ['watch', 'smartwatch'],
  shoes: ['shoe', 'sneakers', 'footwear', 'joote', 'joota', 'sandals'],
  joote: ['shoes', 'sneakers', 'footwear', 'shoe'],
  joota: ['shoes', 'sneakers', 'footwear', 'shoe'],
  kapde: ['clothes', 'clothing', 'fashion', 'kurta', 'shirt', 'dress', 'apparel'],
  clothes: ['clothing', 'kapde', 'fashion', 'apparel', 'wear'],
  kurta: ['kurti', 'ethnic', 'clothing', 'kapde'],
  chai: ['tea', 'patti', 'masala'],
  tea: ['chai', 'patti', 'masala'],
  bottle: ['flask', 'thermos', 'sipper', 'botal'],
  botal: ['bottle', 'flask', 'thermos'],
  laptop: ['notebook', 'computer', 'macbook', 'pc'],
  bag: ['backpack', 'purse', 'tote', 'thaila'],
  discount: ['offer', 'sale', 'deal', 'sasta', 'cheap'],
  cheap: ['budget', 'affordable', 'sasta', 'under'],
  sasta: ['budget', 'affordable', 'cheap', 'under'],
};

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'have', 'has',
  'you', 'your', 'me', 'my', 'i', 'we', 'our', 'can', 'could', 'would', 'will',
  'show', 'give', 'tell', 'find', 'search', 'looking', 'look', 'want', 'need',
  'buy', 'get', 'please', 'pls', 'plz', 'any', 'some', 'all', 'list', 'what',
  'which', 'how', 'much', 'price', 'cost', 'rate', 'rates', 'kimat', 'keemat',
  'daam', 'kitne', 'kitna', 'kitni', 'ka', 'ki', 'ke', 'hai', 'hain', 'mein',
  'me', 'pe', 'par', 'kya', 'milega', 'milegi', 'chahiye', 'dikhao', 'dikhaye',
  'batao', 'bataiye', 'under', 'below', 'less', 'than', 'max', 'upto', 'up', 'to',
  'within', 'andar', 'tak', 'se', 'in', 'for', 'of', 'with', 'on', 'at', 'from',
  'available', 'stock', 'product', 'products', 'item', 'items', 'good', 'best',
  'rs', 'inr', 'usd', 'eur', 'gbp', 'rupees', 'rupaye', 'dollars',
]);

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeQuery(raw: string): string[] {
  return normalizeText(raw)
    .split(' ')
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));
}

function bigrams(str: string): Map<string, number> {
  const s = ` ${str} `;
  const map = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const bg = s.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bgA = bigrams(a);
  const bgB = bigrams(b);
  let overlap = 0;
  for (const [bg, countA] of bgA.entries()) {
    const countB = bgB.get(bg) || 0;
    overlap += Math.min(countA, countB);
  }
  return (2 * overlap) / (a.length + b.length);
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function tokenFuzzyScore(queryTok: string, targetTok: string): number {
  if (queryTok === targetTok) return 1.0;
  if (targetTok.startsWith(queryTok) && queryTok.length >= 3) return 0.88;
  if (queryTok.startsWith(targetTok) && targetTok.length >= 3) return 0.82;
  if (targetTok.includes(queryTok) && queryTok.length >= 4) return 0.78;
  const syns = BUYER_SYNONYMS[queryTok];
  if (syns && syns.includes(targetTok)) return 0.85;
  const maxLen = Math.max(queryTok.length, targetTok.length);
  if (maxLen >= 4) {
    const dist = damerauLevenshtein(queryTok, targetTok);
    const sim = 1 - dist / maxLen;
    if (dist <= 2 && sim >= 0.62) {
      return Math.max(sim * 0.9, diceSimilarity(queryTok, targetTok) * 0.88);
    }
  }
  const dice = diceSimilarity(queryTok, targetTok);
  return dice >= 0.64 ? dice * 0.84 : 0;
}

export function extractPriceBounds(raw: string): {
  maxPrice: number | null;
  minPrice: number | null;
} {
  let maxPrice: number | null = null;
  let minPrice: number | null = null;
  const lower = raw.toLowerCase();

  const maxPatterns = [
    /(?:under|below|less\s+than|max|upto|up\s+to|within|budget)\s*(?:of\s*)?(?:rs\.?|inr|₹|\$|€|£)?\s*([\d,]+(?:\.\d+)?)/i,
    /(?:rs\.?|inr|₹|\$|€|£)?\s*([\d,]+(?:\.\d+)?)\s*(?:ke\s+andar|se\s+kam|tak|under|max|or\s+less)/i,
  ];
  for (const re of maxPatterns) {
    const m = re.exec(lower);
    if (m) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) {
        maxPrice = val;
        break;
      }
    }
  }

  const minPatterns = [
    /(?:above|over|more\s+than|min|starting\s+from)\s*(?:rs\.?|inr|₹|\$|€|£)?\s*([\d,]+(?:\.\d+)?)/i,
    /(?:rs\.?|inr|₹|\$|€|£)?\s*([\d,]+(?:\.\d+)?)\s*(?:se\s+zyada|se\s+upar|plus)/i,
  ];
  for (const re of minPatterns) {
    const m = re.exec(lower);
    if (m) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) {
        minPrice = val;
        break;
      }
    }
  }

  return { maxPrice, minPrice };
}

function detectCurrencyCode(raw: string, fallback: SupportedCurrencyCode): SupportedCurrencyCode {
  if (/₹|\brs\.?\b|\binr\b|\brupees?\b|\brupaye\b/i.test(raw)) return 'INR';
  if (/\$|\busd\b|\bdollars?\b/i.test(raw)) return 'USD';
  if (/€|\beur\b|\beuros?\b/i.test(raw)) return 'EUR';
  if (/£|\bgbp\b|\bpounds?\b/i.test(raw)) return 'GBP';
  if (/\baed\b/i.test(raw)) return 'AED';
  if (/\bsar\b/i.test(raw)) return 'SAR';
  if (/\bidr\b|\brp\.?\b/i.test(raw)) return 'IDR';
  return fallback;
}

export function parseSellerAddProductCommand(
  raw: string,
  defaultCurrency: SupportedCurrencyCode = 'INR'
): ParsedAddProductCommand | null {
  const trimmed = raw.trim();
  const cmdMatch =
    /^(?:please\s+)?(?:add|create|list|new)\s+(?:a\s+|new\s+)?(?:product|item|listing)\s*[:-]?\s*(.+)$/i.exec(
      trimmed
    ) ||
    /^(?:product|item)\s+add\s*[:-]?\s*(.+)$/i.exec(trimmed);
  if (!cmdMatch) return null;

  const body = cmdMatch[1].trim();
  if (body.length < 3) return null;

  // Extract explicit key-value markers cleanly
  const fieldRe =
    /\b(category|cat|price|rate|cost|sku|stock|desc|description|tags?|variants?|unit)\s*[:=]?\s*/gi;
  const markers: Array<{ key: string; start: number; valueStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = fieldRe.exec(body)) !== null) {
    markers.push({
      key: m[1].toLowerCase(),
      start: m.index,
      valueStart: m.index + m[0].length,
    });
  }

  let name = '';
  const values: Record<string, string> = {};
  if (markers.length > 0) {
    name = body.slice(0, markers[0].start).replace(/[,;|]+$/, '').trim();
    for (let i = 0; i < markers.length; i++) {
      const end = i + 1 < markers.length ? markers[i + 1].start : body.length;
      const val = body.slice(markers[i].valueStart, end).replace(/[,;|]+$/, '').trim();
      values[markers[i].key] = val;
    }
  } else {
    // Shorthand format: "add product Masala Chai 250g ₹240 in Grocery"
    let work = body;
    const catInMatch = /\s+(?:in|under)\s+([a-zA-Z0-9\s&]{2,32})$/i.exec(work);
    if (catInMatch) {
      values.category = catInMatch[1].trim();
      work = work.slice(0, catInMatch.index).trim();
    }
    const priceMatch = /(?:₹|rs\.?|inr|\$|€|£)\s*([\d,]+(?:\.\d+)?)/i.exec(work);
    if (priceMatch) {
      values.price = priceMatch[0];
      work = work.replace(priceMatch[0], ' ').replace(/\s+/g, ' ').trim();
    } else {
      const trailingNum = /\s+([\d,]+(?:\.\d+)?)\s*$/.exec(work);
      if (trailingNum) {
        values.price = trailingNum[1];
        work = work.slice(0, trailingNum.index).trim();
      }
    }
    name = work.replace(/[,;|]+$/, '').trim();
  }

  if (!name || name.length < 2) return null;

  const rawPrice = values.price || values.rate || values.cost || '';
  const numMatch = /([\d,]+(?:\.\d+)?)/.exec(rawPrice);
  const price = numMatch ? Number(numMatch[1].replace(/,/g, '')) : 0;
  if (!Number.isFinite(price) || price < 0) return null;

  const currency = detectCurrencyCode(`${rawPrice} ${body}`, defaultCurrency);
  const categoryName = (values.category || values.cat || 'General').trim().slice(0, 48);

  const rawStock = (values.stock || '').toLowerCase();
  let stockStatus: StockStatus = 'in_stock';
  if (/out|sold|no|0|unavailable|khatam/.test(rawStock)) stockStatus = 'out_of_stock';
  else if (/low|few|limited|kam/.test(rawStock)) stockStatus = 'low_stock';

  const rawTags = values.tags || values.tag || '';
  const parsedTags = rawTags
    ? rawTags.split(/[,;/]+/).map((t) => t.trim().toLowerCase()).filter(Boolean)
    : tokenizeQuery(`${name} ${categoryName}`).slice(0, 6);

  const rawVariants = values.variants || values.variant || '';
  const variants = rawVariants
    ? rawVariants.split(/[,;/]+/).map((v) => v.trim()).filter(Boolean)
    : undefined;

  return {
    name: name.slice(0, 80),
    categoryName: categoryName || 'General',
    price,
    currency,
    unit: values.unit?.trim().slice(0, 32) || undefined,
    sku: values.sku?.trim().toUpperCase().slice(0, 32) || undefined,
    stockStatus,
    description: (values.description || values.desc || '').trim().slice(0, 240) || undefined,
    tags: [...new Set(parsedTags)].slice(0, 10),
    variants: variants?.length ? variants.slice(0, 8) : undefined,
  };
}

export function findCategoryMatch(
  raw: string,
  categories: CatalogCategory[]
): CatalogCategory | null {
  const norm = normalizeText(raw);
  if (!norm) return null;
  const tokens = tokenizeQuery(raw);
  let best: { cat: CatalogCategory; score: number } | null = null;

  for (const cat of categories) {
    const catNorm = normalizeText(cat.name);
    const candidates = [catNorm, cat.slug.replace(/-/g, ' '), ...(cat.aliases || []).map(normalizeText)];
    let catScore = 0;

    for (const c of candidates) {
      if (!c) continue;
      if (norm === c) {
        catScore = Math.max(catScore, 1.0);
        continue;
      }
      if (norm.includes(c) && c.length >= 3) {
        catScore = Math.max(catScore, 0.9);
        continue;
      }
      const cTokens = c.split(' ').filter((t) => t.length >= 2);
      for (const qt of tokens) {
        for (const ct of cTokens) {
          if (qt === ct) {
            catScore = Math.max(catScore, 0.92);
          } else if (ct.length >= 5 && qt.length >= 5) {
            const fs = tokenFuzzyScore(qt, ct);
            if (fs >= 0.82) catScore = Math.max(catScore, fs * 0.86);
          }
        }
      }
    }

    if (catScore >= 0.8 && (!best || catScore > best.score)) {
      best = { cat, score: catScore };
    }
  }
  return best?.cat || null;
}

export function matchProductsInCatalog(
  rawQuery: string,
  catalog: BusinessCatalogSnapshot,
  opts?: { limit?: number; onlyInStock?: boolean; maxPrice?: number | null; minPrice?: number | null }
): ProductMatchResult[] {
  const limit = opts?.limit ?? 5;
  const normQuery = normalizeText(rawQuery);
  const queryTokens = tokenizeQuery(rawQuery);
  const bounds = extractPriceBounds(rawQuery);
  const maxPrice = opts?.maxPrice ?? bounds.maxPrice;
  const minPrice = opts?.minPrice ?? bounds.minPrice;
  const onlyInStock =
    opts?.onlyInStock ?? /\b(in\s+stock|available\s+now|ready\s+stock|milega)\b/i.test(rawQuery);

  const matchedCat = findCategoryMatch(rawQuery, catalog.categories);
  const results: ProductMatchResult[] = [];

  for (const product of catalog.products) {
    if (onlyInStock && product.stockStatus === 'out_of_stock') continue;
    if (maxPrice !== null && product.price > maxPrice) continue;
    if (minPrice !== null && product.price < minPrice) continue;

    const nameNorm = normalizeText(product.name);
    const skuNorm = (product.sku || '').toLowerCase();
    const catNorm = normalizeText(product.categoryName);
    const descNorm = normalizeText(product.description || '');
    const tagsNorm = product.tags.map(normalizeText);
    const unitNorm = normalizeText(product.unit || '');

    // 1. Exact SKU match
    if (skuNorm && normQuery.includes(skuNorm)) {
      results.push({
        product,
        score: 1.0,
        matchedBy: 'sku',
        evidence: `SKU match (${product.sku})`,
      });
      continue;
    }

    // 2. Exact title or full substring match
    if (normQuery === nameNorm || (normQuery.length >= 4 && nameNorm.includes(normQuery))) {
      results.push({
        product,
        score: 0.96,
        matchedBy: 'exact',
        evidence: 'Exact product name match',
      });
      continue;
    }

    // 3. Pattern match (regex word boundaries / model numbers like "x2", "250g", "1l")
    const modelPatterns = rawQuery.toLowerCase().match(/\b[a-z]+\d+[a-z]*|\d+(?:gb|tb|ml|l|g|kg|w|mah|inch)\b/gi) || [];
    let patternHit = false;
    for (const pat of modelPatterns) {
      if (`${nameNorm} ${skuNorm} ${unitNorm} ${descNorm}`.includes(pat.toLowerCase())) {
        patternHit = true;
        break;
      }
    }

    // 4. Multi-token weighted fuzzy + synonym + typo ensemble
    const nameTokens = nameNorm.split(' ').filter((t) => t.length >= 2);
    const allProductTokens = [
      ...new Set([
        ...nameTokens,
        ...tagsNorm.flatMap((t) => t.split(' ')).filter((t) => t.length >= 2),
        ...catNorm.split(' ').filter((t) => t.length >= 2),
        ...descNorm.split(' ').filter((t) => t.length >= 3),
      ]),
    ];

    let totalTokenScore = 0;
    let maxSingleScore = 0;
    let usedFuzzyTypo = false;
    let tagDirectHit = false;
    const matchedTerms: string[] = [];

    for (const qt of queryTokens) {
      let bestTok = 0;
      let tokWasFuzzy = false;
      for (const pt of allProductTokens) {
        const s = tokenFuzzyScore(qt, pt);
        if (s > bestTok) {
          bestTok = s;
          tokWasFuzzy = s < 0.99 && s >= 0.62 && qt !== pt && !BUYER_SYNONYMS[qt]?.includes(pt);
        }
      }
      if (bestTok >= 0.8 && tagsNorm.includes(qt)) tagDirectHit = true;
      if (bestTok >= 0.62) {
        totalTokenScore += bestTok;
        if (bestTok > maxSingleScore) maxSingleScore = bestTok;
        if (tokWasFuzzy) usedFuzzyTypo = true;
        matchedTerms.push(qt);
      }
    }

    const coverage = queryTokens.length > 0 ? totalTokenScore / queryTokens.length : 0;
    const wholeDice = queryTokens.length > 0 ? diceSimilarity(queryTokens.join(' '), nameNorm) : 0;
    let score = 0.62 * coverage + 0.24 * maxSingleScore + 0.14 * wholeDice;
    if (patternHit) score = Math.max(score, 0.84);
    if (matchedCat && product.categoryId === matchedCat.id) {
      score = Math.max(score, 0.72);
    }

    // Price-only filter match (e.g., "under 1500" or "below ₹1000")
    if (queryTokens.length === 0 && (maxPrice !== null || minPrice !== null)) {
      results.push({
        product,
        score: 0.75,
        matchedBy: 'price_filter',
        evidence: maxPrice !== null ? `Under ${formatCatalogPrice(maxPrice, product.currency)}` : `Above ${formatCatalogPrice(minPrice!, product.currency)}`,
      });
      continue;
    }

    if (score >= 0.44 || (matchedCat && product.categoryId === matchedCat.id)) {
      let matchedBy: ProductMatchMethod = 'pattern';
      let evidence = matchedTerms.length ? `Matched: ${matchedTerms.join(', ')}` : 'Pattern match';
      if (patternHit) {
        matchedBy = 'pattern';
        evidence = `Pattern match (${modelPatterns.join(', ')})`;
      } else if (usedFuzzyTypo && !tagDirectHit) {
        matchedBy = 'fuzzy_typo';
        evidence = `Fuzzy match (${matchedTerms.join(', ')})`;
      } else if (tagDirectHit) {
        matchedBy = 'tag';
        evidence = `Tag match (${matchedTerms.join(', ')})`;
      } else if (matchedCat && product.categoryId === matchedCat.id && matchedTerms.length <= 1) {
        matchedBy = 'category';
        evidence = `Category: ${product.categoryName}`;
      }

      results.push({
        product,
        score: Math.min(0.99, Number(score.toFixed(3))),
        matchedBy,
        evidence,
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score || a.product.price - b.product.price)
    .slice(0, limit);
}

export function detectBusinessProductIntent(
  raw: string,
  catalog: BusinessCatalogSnapshot,
  defaultCurrency: SupportedCurrencyCode = 'INR'
): BusinessProductIntent {
  const text = raw.trim();
  const bounds = extractPriceBounds(text);
  const onlyInStock = /\b(in\s+stock|available\s+now|ready\s+stock|milega)\b/i.test(text);

  // 1. Seller natural-language "add product ..."
  const addCommand = parseSellerAddProductCommand(text, defaultCurrency);
  if (addCommand) {
    return {
      kind: 'add_product',
      query: addCommand.name,
      categoryHint: addCommand.categoryName,
      maxPrice: null,
      minPrice: null,
      onlyInStock: false,
      googleQuery: null,
      addCommand,
    };
  }

  // 2. Explicit Google fetch / live market lookup for a product
  const googleRe =
    /^(?:google|search\s+(?:on\s+)?google(?:\s+for)?|fetch\s+(?:from\s+)?google(?:\s+for)?|find\s+on\s+google(?:\s+for)?|check\s+market\s+price(?:\s+of|\s+for)?|market\s+rate(?:\s+of|\s+for)?|online\s+price(?:\s+of|\s+for)?|latest\s+(?:price|review|specs?)\s+(?:of|for))\s*[:\-]?\s*(.+)$/i;
  const gMatch = googleRe.exec(text);
  if (gMatch && gMatch[1].trim().length >= 2) {
    const googleQuery = gMatch[1].trim().slice(0, 80);
    return {
      kind: 'google_product_fetch',
      query: googleQuery,
      categoryHint: null,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery,
      addCommand: null,
    };
  }
  if (/\b(?:on\s+google|from\s+google|google\s+search|market\s+price)\b/i.test(text)) {
    const cleaned = text
      .replace(/\b(?:search|fetch|find|check|look\s*up|show|get|on\s+google|from\s+google|google\s+search|google|please|pls|for|me|about)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (cleaned.length >= 2) {
      return {
        kind: 'google_product_fetch',
        query: cleaned,
        categoryHint: null,
        maxPrice: bounds.maxPrice,
        minPrice: bounds.minPrice,
        onlyInStock,
        googleQuery: cleaned,
        addCommand: null,
      };
    }
  }

  // 3. List categories
  if (
    /\b(categories|category\s+list|what\s+categories|all\s+categories|departments|types\s+of\s+products|kya\s+kya\s+rakhte\s+ho|kya\s+kya\s+milta\s+hai|browse\s+categories)\b/i.test(
      text
    )
  ) {
    return {
      kind: 'list_categories',
      query: text,
      categoryHint: null,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery: null,
      addCommand: null,
    };
  }

  // 4. List all products / catalog
  if (
    /\b(all\s+products|show\s+catalog|view\s+catalog|product\s+list|list\s+products|full\s+menu|what\s+do\s+you\s+sell|browse\s+products|items\s+available|kya\s+bechte\s+ho|catalog\s+dikhao)\b/i.test(
      text
    )
  ) {
    return {
      kind: 'list_products',
      query: text,
      categoryHint: null,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery: null,
      addCommand: null,
    };
  }

  // 5. Category browse or fuzzy product search / price filter
  const matchedCat = findCategoryMatch(text, catalog.categories);
  const matches = matchProductsInCatalog(text, catalog, {
    limit: 5,
    onlyInStock,
    maxPrice: bounds.maxPrice,
    minPrice: bounds.minPrice,
  });

  const asksPrice = /\b(price|pricing|cost|rate|rates|kimat|keemat|daam|how\s+much|kitne|kitna)\b/i.test(text);
  if (matches.length > 0) {
    return {
      kind: asksPrice ? 'price_check' : matchedCat && matches[0].matchedBy === 'category' ? 'browse_category' : 'product_search',
      query: text,
      categoryHint: matchedCat?.name || matches[0].product.categoryName,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery: null,
      addCommand: null,
    };
  }

  if (bounds.maxPrice !== null || bounds.minPrice !== null) {
    return {
      kind: 'product_search',
      query: text,
      categoryHint: matchedCat?.name || null,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery: null,
      addCommand: null,
    };
  }

  if (matchedCat) {
    return {
      kind: 'browse_category',
      query: text,
      categoryHint: matchedCat.name,
      maxPrice: bounds.maxPrice,
      minPrice: bounds.minPrice,
      onlyInStock,
      googleQuery: null,
      addCommand: null,
    };
  }

  return {
    kind: null,
    query: text,
    categoryHint: null,
    maxPrice: null,
    minPrice: null,
    onlyInStock: false,
    googleQuery: null,
    addCommand: null,
  };
}

function stockBadge(status: StockStatus, isHi: boolean): string {
  if (status === 'in_stock') return isHi ? 'In stock' : 'In stock';
  if (status === 'low_stock') return isHi ? 'Limited stock' : 'Low stock';
  return isHi ? 'Out of stock' : 'Out of stock';
}

export function formatProductCardLine(
  p: CatalogProduct,
  index: number,
  isHi: boolean,
  evidence?: string
): string {
  const unit = p.unit ? ` (${p.unit})` : '';
  const head = `${index + 1}. ${p.name}${unit} — ${formatCatalogPrice(p.price, p.currency)} · ${stockBadge(p.stockStatus, isHi)}`;
  const meta: string[] = [p.categoryName];
  if (p.sku) meta.push(`SKU: ${p.sku}`);
  if (evidence && /fuzzy|pattern/i.test(evidence)) meta.push(evidence);
  const lines = [head, `   ${meta.join(' · ')}`];
  if (p.description) lines.push(`   ${p.description}`);
  if (p.variants?.length) lines.push(`   Options: ${p.variants.join(', ')}`);
  return lines.join('\n');
}

export function formatCatalogCategoriesReply(
  catalog: BusinessCatalogSnapshot,
  language: 'en' | 'hi-Latn' | 'hi' | 'es'
): { reply: string; quickReplies: ConversationalQuickReply[] } {
  const isHi = language === 'hi-Latn' || language === 'hi';
  if (catalog.categories.length === 0) {
    return {
      reply: isHi
        ? 'Abhi catalog mein koi category add nahi hai. Aap "Products" panel se ya directly chat mein "add product Name category Category price 499" likhkar add kar sakte ho.'
        : 'No categories are set up yet. Open the Catalog panel above or type "add product Name category Category price 499" right here to add your first item.',
      quickReplies: [],
    };
  }

  const lines = catalog.categories.map((cat) => {
    const count = catalog.products.filter((p) => p.categoryId === cat.id).length;
    const desc = cat.description ? ` — ${cat.description}` : '';
    return `• ${cat.name} (${count} ${count === 1 ? 'item' : 'items'})${desc}`;
  });

  const intro = isHi
    ? 'Hamari categories yeh rahi:'
    : 'Here are our product categories:';
  const outro = isHi
    ? 'Kaunsi category dekhna chahenge? Ya budget likhein jaise "under 1500".'
    : 'Which category would you like to browse? You can also filter by budget like "under 1500".';

  const quickReplies: ConversationalQuickReply[] = catalog.categories.slice(0, 3).map((cat) => ({
    id: `cat-${cat.slug}`,
    label: cat.name.slice(0, 20),
    text: `Show ${cat.name} products`,
  }));

  return {
    reply: `${intro}\n\n${lines.join('\n')}\n\n${outro}`,
    quickReplies,
  };
}

export function formatProductSearchReply(params: {
  matches: ProductMatchResult[];
  query: string;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  googleItems?: GoogleProductNewsItem[];
  catalog: BusinessCatalogSnapshot;
}): { reply: string; quickReplies: ConversationalQuickReply[]; hasLinks: boolean } {
  const { matches, query, language, googleItems = [] } = params;
  const isHi = language === 'hi-Latn' || language === 'hi';

  const sections: string[] = [];
  if (matches.length > 0) {
    const header = isHi
      ? `Aapke message ke hisaab se yeh best matching products mile:`
      : `Here are the best matching products for "${query}":`;
    sections.push(header);
    sections.push(
      matches
        .map((m, idx) => formatProductCardLine(m.product, idx, isHi, m.evidence))
        .join('\n\n')
    );
  } else {
    sections.push(
      isHi
        ? `"${query}" ke liye catalog mein exact product nahi mila.`
        : `I didn't find an exact match for "${query}" in our catalog.`
    );
  }

  let hasLinks = false;
  if (googleItems.length > 0) {
    hasLinks = true;
    const gHeader = isHi
      ? 'Google se latest product & market updates:'
      : 'Latest product & market updates from Google:';
    const gLines = googleItems.map((it) => `• ${it.title} (${it.source})\n${it.link}`);
    sections.push(`${gHeader}\n${gLines.join('\n')}`);
  }

  const closing =
    matches.length > 0
      ? isHi
        ? 'Kisi product ka variant, bulk price ya Google market review dekhna ho toh bataiye!'
        : 'Would you like variant details, bulk pricing, or a quick Google market check on any of these?'
      : isHi
        ? 'Aap koi aur naam, budget (jaise "under 2000"), ya "Google <product>" try kar sakte ho.'
        : 'Try another keyword, a budget filter like "under 2000", or ask "Google <product>" to check market info.';
  sections.push(closing);

  const quickReplies: ConversationalQuickReply[] = [];
  if (matches.length > 0) {
    const first = matches[0].product;
    quickReplies.push({
      id: `google-${first.id}`,
      label: 'Check Google info',
      text: `Google ${first.name}`,
    });
    if (first.categoryName) {
      quickReplies.push({
        id: `more-${first.categoryId}`,
        label: `More ${first.categoryName.split(' ')[0]}`,
        text: `Show ${first.categoryName} products`,
      });
    }
    quickReplies.push({
      id: 'all-cats',
      label: 'All categories',
      text: 'Show categories',
    });
  } else {
    quickReplies.push(
      { id: 'browse-cats', label: 'Browse categories', text: 'Show categories' },
      { id: 'google-try', label: 'Search on Google', text: `Google ${query.slice(0, 40)}` }
    );
  }

  return {
    reply: sections.join('\n\n'),
    quickReplies: quickReplies.slice(0, 3),
    hasLinks,
  };
}
