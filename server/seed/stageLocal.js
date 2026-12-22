import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// Dedicated, loopback-only development database. Do not load application secrets.
process.env.NODE_ENV = 'test';
delete process.env.ORDERIT_TEST_REDIS;
const { importCatalog } = await import('./importCatalog.js');
const { Product } = await import('../models/Product.js');
const dbPath = fileURLToPath(new URL('../../.catalog-staging/', import.meta.url));
fs.mkdirSync(dbPath, { recursive: true });
const rows = JSON.parse(fs.readFileSync(new URL('./data/catalog-reviewed.json', import.meta.url)));
const replica = new MongoMemoryReplSet({
  instanceOpts: [{ dbPath, port: 57831 }],
  replSet: { count: 1, name: 'catalogStage', storageEngine: 'wiredTiger', ip: '127.0.0.1' },
});
async function withDatabase(work) {
  await replica.start();
  try {
    await mongoose.connect(replica.getUri('orderit_catalog'), { serverSelectionTimeoutMS: 5000 });
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));
    return await work();
  } finally {
    await mongoose.disconnect();
    await replica.stop({ doCleanup: false, force: false });
  }
}
const ids = await withDatabase(async () => {
  const result = await importCatalog(rows);
  console.log('Drafts inserted', result.added, 'updated', result.updated);
  return Product.distinct('_id', { catalogDraft: true });
});
await withDatabase(async () => {
  const count = await Product.countDocuments({ _id: { $in: ids }, isActive: false, catalogDraft: true });
  assert.equal(count, ids.length);
  assert.ok(count >= rows.length);
  console.log('Inactive drafts after restart', count);
});
