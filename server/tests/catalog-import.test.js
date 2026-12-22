import fs from 'node:fs';
import { connectTestDb, closeTestDb } from './helpers/setup.js';
import { targets } from '../seed/catalogTargets.js';
import { coverage, prepare, categories } from '../seed/catalog.js';
import { importCatalog } from '../seed/importCatalog.js';
import { slugify } from '../utils/slugify.js';
import { Product } from '../models/Product.js';
import { Brand } from '../models/Brand.js';
import { Category } from '../models/Category.js';
import { updateProduct, bulkUpdateStatus, getProductBySlug, listProducts } from '../services/product.service.js';

const data = JSON.parse(fs.readFileSync(new URL('../seed/data/catalog-reviewed.json', import.meta.url)));
beforeAll(() => connectTestDb('catalog_import'));
afterAll(closeTestDb);

test('requires traceable facts and refuses unsupported claims or duplicate models', () => {
  expect(prepare(data)).toHaveLength(data.length);
  const original = data[0];
  const bad = patch => () => prepare([{ ...original, ...patch }]);
  expect(bad({ rating: 5 })).toThrow();
  expect(bad({ verifiedAt: '2999-01-01' })).toThrow();
  expect(bad({ verifiedAt: '2026-02-31' })).toThrow();
  expect(bad({ specificationUrl: 'javascript:alert(1)' })).toThrow();
  expect(bad({ mrp: original.price * 2 })).toThrow();
  expect(bad({ images: [{ ...original.images[0], license: 'educational only' }] })).toThrow();
  expect(() => prepare([original, { ...original, category: 'Accessories' }])).toThrow(/Duplicate/);
});

test('a full count alone cannot hide an imbalanced category', () => {
  const counts = categories.flatMap(category => Array.from({ length: 400 }, (_, index) =>
    ({ category, subCategory: targets[category][index % targets[category].length] })));
  expect(coverage(counts).complete).toBe(true);
  counts[0] = counts.at(-1);
  expect(coverage(counts).complete).toBe(false);
});

test('publication fails closed before any writes and a late duplicate rolls back catalog inserts', async () => {
  await expect(importCatalog(data, { publish: true })).rejects.toThrow(/400/);
  expect(await Product.countDocuments()).toBe(0);
  await importCatalog([data[1]]);
  const original = await Product.findOne();
  const collision = { ...data[1], modelName: '4 Model B', listingUrl: data[1].listingUrl };
  await Product.updateOne({ _id: original._id }, { $unset: { catalogKey: 1, source: 1 } });
  await expect(importCatalog([data[2], collision])).rejects.toThrow(/duplicate key/i);
  expect(await Brand.exists({ name: data[2].brand })).toBeNull();
  expect(await Category.exists({ name: data[2].category })).toBeNull();
  expect(await Product.countDocuments()).toBe(1);
  await Product.updateOne({ _id: original._id }, { $set: { catalogKey: original.catalogKey, source: original.source } });
});

test('reimport preserves identity, commerce counters, credits and draft visibility', async () => {
  await importCatalog(data);
  const product = await Product.findOne({ name: data[0].name });
  expect(product.source.verification).toBe('reviewed');
  expect(product.images[0].licenseUrl).toBe(data[0].images[0].licenseUrl);
  expect(product.numReviews).toBe(0);
  await Product.updateOne({ _id: product._id }, { stock: 12, reservedCount: 2, numReviews: 3, soldCount: 4 });
  expect((await importCatalog(data)).added).toBe(0);
  const after = await Product.findById(product._id);
  expect(after).toMatchObject({ stock: 12, reservedCount: 2, numReviews: 3, soldCount: 4, sku: product.sku, slug: product.slug });
  expect(await Product.countDocuments()).toBe(data.length);
  await expect(updateProduct(product._id, { isActive: true })).rejects.toThrow(/drafts/);
  expect((await bulkUpdateStatus([product._id], true)).modified).toBe(0);
  await expect(getProductBySlug(product.slug)).rejects.toThrow(/not found/);
});

test('all bundled products retain their IDs and URLs while the additional drafts remain private', async () => {
  const old = JSON.parse(fs.readFileSync(new URL('../seed/data/products.json', import.meta.url)));
  const brands = new Map((await Brand.find()).map(b => [b.slug, b._id]));
  const groups = new Map((await Category.find()).map(c => [c.name, c._id]));
  const products = [];
  const used = new Map();
  for (const p of old) {
    const brand = slugify(p.brand);
    if (!brands.has(brand)) brands.set(brand, (await Brand.create({ name: p.brand }))._id);
    if (!groups.has(p.category)) groups.set(p.category, (await Category.create({ name: p.category }))._id);
    const doc = new Product({ ...p, category: groups.get(p.category), brand: brands.get(brand) });
    await doc.validate();
    const n = used.get(doc.slug) || 0;
    used.set(doc.slug, n + 1);
    if (n) doc.slug += '-' + (n + 1);
    products.push(doc.toObject({ virtuals: false }));
  }
  await Product.collection.insertMany(products);
  const before = await Product.find({ isActive: true }).sort({ _id: 1 }).lean();
  expect(before).toHaveLength(240);
  const result = await importCatalog(data);
  expect(result.active).toBe(240);
  const firstPage = await listProducts({ page: 1, limit: 12, sort: 'newest' });
  expect(firstPage.total).toBe(240);
  expect(firstPage.items).toHaveLength(12);
  expect(firstPage.items.every(p => !p.catalogDraft)).toBe(true);
  expect(await Product.find({ isActive: true }).sort({ _id: 1 }).lean()).toEqual(before);
  expect(await Product.countDocuments({ catalogDraft: true })).toBe(data.length);
});
