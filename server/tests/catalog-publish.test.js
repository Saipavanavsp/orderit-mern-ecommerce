import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { categories } from '../seed/catalog.js';
import { Category } from '../models/Category.js';
import { Brand } from '../models/Brand.js';
import { Product } from '../models/Product.js';
import { connectTestDb, closeTestDb } from './helpers/setup.js';

beforeAll(() => connectTestDb('catalog_publish'));
afterAll(closeTestDb);

test('incremental publication keeps original products intact, rejects stale counts and skips exact replays', async () => {
  for (const name of categories) await Category.create({ name });
  const group = await Category.findOne({ name: 'Accessories' });
  const brand = await Brand.create({ name: 'Casio', categories: [group._id] });
  const before = await mongoose.connection.db.collection('products').insertOne({ isActive: true, category: group._id, brand: brand._id });
  const snapshot = await Product.findById(before.insertedId).lean();
  const run = (mode, count) => execFileSync(process.execPath, [
    fileURLToPath(new URL('../seed/addReviewed.js', import.meta.url)), mode, String(count),
  ], { env: { ...process.env, ORDERIT_CATALOG_URI: process.env.TEST_MONGO_URI.split('?')[0].replace(/\/$/, '') + '/catalog_publish' },
    stdio: 'pipe' });
  run('--check', 1);
  expect(await Product.countDocuments()).toBe(1);
  expect(() => run('--insert', 0)).toThrow();
  run('--insert', 1);
  const total = await Product.countDocuments();
  expect(total).toBeGreaterThan(1);
  run('--insert', total);
  expect(await Product.countDocuments()).toBe(total);
  expect(await Product.findById(before.insertedId).lean()).toEqual(snapshot);
  expect(await Product.countDocuments({ stock: 0, isActive: true, 'source.verification': 'reviewed' })).toBe(total - 1);
  expect(await Brand.countDocuments({ name: 'Casio' })).toBe(1);
}, 30000);
