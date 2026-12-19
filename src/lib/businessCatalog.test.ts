import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {
  createStarterBusinessCatalog,
  detectBusinessProductIntent,
  extractPriceBounds,
  formatCatalogCategoriesReply,
  formatProductSearchReply,
  matchProductsInCatalog,
  parseSellerAddProductCommand,
} from './businessCatalog';
import {
  getBusinessCatalog,
  seedStarterCatalogIfEmpty,
  setBusinessCatalogStorePathForTests,
  upsertCatalogCategory,
  upsertCatalogProduct,
  deleteCatalogProduct,
} from '../../server/services/businessCatalogStore';

test('parseSellerAddProductCommand parses structured and shorthand English/Hinglish add-product messages', () => {
  const full = parseSellerAddProductCommand(
    'add product Smart Desk Lamp category Home & Living price 799 stock low sku SDL-09 tags lamp,led,study variants White, Black desc Touch dimmer LED lamp',
    'INR'
  );
  assert.ok(full);
  assert.equal(full.name, 'Smart Desk Lamp');
  assert.equal(full.categoryName, 'Home & Living');
  assert.equal(full.price, 799);
  assert.equal(full.currency, 'INR');
  assert.equal(full.stockStatus, 'low_stock');
  assert.equal(full.sku, 'SDL-09');
  assert.deepEqual(full.tags, ['lamp', 'led', 'study']);
  assert.deepEqual(full.variants, ['White', 'Black']);
  assert.equal(full.description, 'Touch dimmer LED lamp');

  const short = parseSellerAddProductCommand('add item Organic Honey ₹350 in Grocery', 'INR');
  assert.ok(short);
  assert.equal(short.name, 'Organic Honey');
  assert.equal(short.price, 350);
  assert.equal(short.currency, 'INR');
  assert.equal(short.categoryName, 'Grocery');
});

test('matchProductsInCatalog handles SKU, exact, typo/fuzzy, Hinglish synonyms, unit patterns, and price bounds', () => {
  const catalog = createStarterBusinessCatalog('INR');

  // SKU match
  const skuHit = matchProductsInCatalog('PF-SW-01 details', catalog);
  assert.equal(skuHit[0]?.product.id, 'prod-watch-pro');
  assert.equal(skuHit[0]?.matchedBy, 'sku');

  // Fuzzy typo match ("earbds" -> Earbuds)
  const typoHit = matchProductsInCatalog('earbds price?', catalog);
  assert.equal(typoHit[0]?.product.id, 'prod-earbuds-x2');
  assert.ok(typoHit[0].score >= 0.44);

  // Hinglish synonym ("joote dikhao" -> Sneakers)
  const hinglishShoes = matchProductsInCatalog('joote dikhao', catalog);
  assert.equal(hinglishShoes[0]?.product.id, 'prod-sneakers-air');

  // Hinglish budget filter ("1000 ke andar")
  const bounds = extractPriceBounds('1000 ke andar kuch dikhao');
  assert.equal(bounds.maxPrice, 1000);
  const budgetHits = matchProductsInCatalog('1000 ke andar', catalog);
  assert.ok(budgetHits.length >= 2);
  assert.ok(budgetHits.every((m) => m.product.price <= 1000));

  // Pattern/unit match ("250g chai")
  const unitHit = matchProductsInCatalog('250g chai', catalog);
  assert.equal(unitHit[0]?.product.id, 'prod-chai-assam');

  // Regression: unrelated brand query must NOT falsely match Electronics category items
  const iphoneHits = matchProductsInCatalog('iPhone 16 price', catalog);
  assert.equal(iphoneHits.length, 0);
});

test('detectBusinessProductIntent distinguishes add_product, list_categories, list_products, google_product_fetch, and search', () => {
  const catalog = createStarterBusinessCatalog('INR');

  assert.equal(
    detectBusinessProductIntent('Show categories', catalog).kind,
    'list_categories'
  );
  assert.equal(
    detectBusinessProductIntent('Show all products', catalog).kind,
    'list_products'
  );
  assert.equal(
    detectBusinessProductIntent('add product USB Hub category Electronics price 599', catalog).kind,
    'add_product'
  );

  const gIntent = detectBusinessProductIntent('Google iPhone 16 price', catalog);
  assert.equal(gIntent.kind, 'google_product_fetch');
  assert.equal(gIntent.googleQuery, 'iPhone 16 price');

  const priceIntent = detectBusinessProductIntent('earbds price?', catalog);
  assert.equal(priceIntent.kind, 'price_check');
});

test('businessCatalogStore isolates tenants and persists categories and products cleanly', () => {
  const tmpFile = path.join(os.tmpdir(), `relaywa-catalog-test-${Date.now()}.json`);
  setBusinessCatalogStorePathForTests(tmpFile);
  try {
    const seededA = seedStarterCatalogIfEmpty('tenant-a', 'INR');
    assert.ok(seededA.products.length >= 4);
    assert.equal(getBusinessCatalog('tenant-b').products.length, 0);

    upsertCatalogCategory('tenant-b', {
      name: 'Bakery',
      description: 'Fresh breads and cakes',
      aliases: ['cake', 'bread'],
    });
    const prod = upsertCatalogProduct('tenant-b', {
      name: 'Chocolate Truffle Cake',
      categoryName: 'Bakery',
      price: 650,
      currency: 'INR',
      unit: '500g',
      stockStatus: 'in_stock',
      tags: ['cake', 'chocolate', 'birthday'],
    });
    assert.equal(getBusinessCatalog('tenant-b').products.length, 1);
    assert.equal(deleteCatalogProduct('tenant-b', prod.id), true);
    assert.equal(getBusinessCatalog('tenant-b').products.length, 0);
    // tenant-a untouched
    assert.ok(getBusinessCatalog('tenant-a').products.length >= 4);
  } finally {
    setBusinessCatalogStorePathForTests(null);
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
});

test('formatCatalogCategoriesReply and formatProductSearchReply produce interactive chips and safe links', () => {
  const catalog = createStarterBusinessCatalog('INR');
  const catResp = formatCatalogCategoriesReply(catalog, 'en');
  assert.match(catResp.reply, /Electronics/);
  assert.ok(catResp.quickReplies.length > 0);

  const matches = matchProductsInCatalog('earbds', catalog);
  const searchResp = formatProductSearchReply({
    matches,
    query: 'earbds',
    language: 'en',
    catalog,
    googleItems: [
      {
        title: 'Best TWS Earbuds 2026',
        link: 'https://news.google.com/rss/articles/example',
        source: 'TechCrunch',
      },
    ],
  });
  assert.match(searchResp.reply, /SoundWave Wireless Earbuds X2/);
  assert.match(searchResp.reply, /news\.google\.com/);
  assert.equal(searchResp.hasLinks, true);
  assert.ok(searchResp.quickReplies.length > 0);
});
