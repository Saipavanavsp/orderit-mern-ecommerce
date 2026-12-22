import fs from 'node:fs';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { categories, prepare } from './catalog.js';
import { slugify } from '../utils/slugify.js';

// Use the native driver for inserts. Never sync indexes or seed the target database.
process.env.NODE_ENV = 'test';
const { Product } = await import('../models/Product.js');
const { Brand } = await import('../models/Brand.js');
const feed = JSON.parse(fs.readFileSync(new URL('./data/catalog-reviewed.json', import.meta.url)));
const rows = prepare(feed);
const client = new mongoose.mongo.MongoClient(process.env.ORDERIT_CATALOG_URI, { serverSelectionTimeoutMS: 10000 });
const write = process.argv[2] === '--insert';
const expected = Number(process.argv[3]);
const now = new Date();
try {
  await client.connect();
  const db = client.db();
  await client.withSession(session => session.withTransaction(async () => {
    const products = db.collection('products');
    const opts = { session };
    const active = await products.countDocuments({ isActive: true }, opts);
    assert.equal(active, expected, 'Unexpected baseline');
    const groups = await db.collection('categories').find({ isActive: true }, opts).toArray();
    assert.deepEqual(groups.map(g => g.name).sort(), [...categories].sort());
    const makers = await db.collection('brands').find({}, opts).toArray();
    const pending = [];
    const addedBrands = [];
    const links = [];
    for (const p of rows) {
      assert.equal(p.stock, 0, 'No sellable stock without merchant confirmation');
      const slug = slugify(p.name);
      const duplicate = await products.findOne({ $or: [{ sku: p.sku }, { slug }, { catalogKey: p.catalogKey },
        { 'source.listingUrl': p.source.listingUrl }, { 'source.sourceId': p.source.sourceId }] }, opts);
      if (duplicate) {
        assert.equal(duplicate.catalogKey, p.catalogKey, 'Identity conflict');
        assert.equal(duplicate.sku, p.sku, 'Unexpected SKU');
        continue;
      }
      const group = groups.find(g => g.name === p.category);
      let brand = makers.find(b => b.slug === slugify(p.brand));
      if (!brand) {
        const b = new Brand({ name: p.brand, categories: [group._id] });
        await b.validate();
        brand = { ...b.toObject({ virtuals: false }), createdAt: now, updatedAt: now };
        makers.push(brand);
        addedBrands.push(brand);
      }
      assert.ok(brand.isActive);
      const photo = p.images[0];
      const credit = 'Photo by ' + photo.creator + ' (' + photo.license + '). ' + photo.sourceUrl + ' ' + photo.licenseUrl;
      const doc = new Product({ ...p, category: group._id, brand: brand._id, isActive: true,
        description: p.description + '\n\nOrderIt demo price. No inventory available for sale.\n' + credit });
      await doc.validate();
      pending.push({ ...doc.toObject({ virtuals: false }), createdAt: now, updatedAt: now });
      links.push({ group, brand, sub: p.subCategory });
    }
    for (const group of groups) {
      const count = await products.countDocuments({ category: group._id, isActive: true }, opts);
      const additions = pending.filter(doc => doc.category.equals(group._id)).length;
      assert.ok(count + additions <= 400, 'Category quota exceeded');
      console.log(group.name, count, '+', additions);
    }
    if (!write || !pending.length) return;
    for (const brand of addedBrands) await db.collection('brands').insertOne(brand, opts);
    for (const { group, brand, sub } of links) {
      await db.collection('brands').updateOne({ _id: brand._id }, { $addToSet: { categories: group._id } }, opts);
      await db.collection('categories').updateOne({ _id: group._id }, { $addToSet: { subCategories: sub } }, opts);
    }
    await products.insertMany(pending, opts);
    assert.equal(await products.countDocuments({ isActive: true }, opts), active + pending.length);
    assert.equal(await products.countDocuments({ _id: { $in: pending.map(doc => doc._id) },
      isActive: true, stock: 0, numReviews: 0 }, opts), pending.length);
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
  console.log(write ? 'Committed' : 'Read-only preflight passed');
} catch (error) {
  console.error('Catalog operation failed', error.name, error.code, error instanceof assert.AssertionError ? error.message : '');
  process.exitCode = 1;
} finally {
  await client.close();
}
