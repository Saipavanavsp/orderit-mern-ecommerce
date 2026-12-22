import mongoose from 'mongoose';
import { slugify } from '../utils/slugify.js';
import fs from 'node:fs';
import { categories, prepare } from './catalog.js';

const manifest = prepare(JSON.parse(fs.readFileSync(new URL('./data/catalog-reviewed.json', import.meta.url))));
const raw = new URL('./data/raw/candidates.json', import.meta.url);
const legacy = new Map();
if (fs.existsSync(raw)) {
  for (const row of Object.values(JSON.parse(fs.readFileSync(raw))).flat()) {
    const model = row.details?.['Item model number'];
    if (model) legacy.set(row.asin, String(model));
  }
}
const client = new mongoose.mongo.MongoClient(process.env.ORDERIT_CATALOG_URI, { serverSelectionTimeoutMS: 10000 });
try {
  await client.connect();
  const db = client.db();
  const taxonomy = await db.collection('categories').find({}, { projection: { name: 1 } }).toArray();
  const products = await db.collection('products').find({ isActive: true }, {
    projection: { name: 1, slug: 1, sku: 1, category: 1, brand: 1, modelNumber: 1, catalogKey: 1, 'source.sourceId': 1, 'source.listingUrl': 1 },
  }).toArray();
  const normalizedModel = p => {
    const model = p.modelNumber || legacy.get(p.source?.sourceId);
    const key = model && slugify(model).replaceAll('-', '');
    if (key) return String(p.brand) + ':' + key;
  };
  const fields = {
    sku: p => p.sku?.toUpperCase(), slug: p => p.slug, sourceId: p => p.source?.sourceId,
    title: p => slugify(p.name), catalogKey: p => p.catalogKey,
    modelNumber: p => p.modelNumber && String(p.brand) + ':' + slugify(p.modelNumber),
    modelIncludingLegacy: normalizedModel,
    listing: p => p.source?.listingUrl,
  };
  const checks = {};
  for (const [key, extract] of Object.entries(fields)) {
    const values = products.map(extract).filter(Boolean);
    checks[key] = { covered: values.length, repeated: values.length - new Set(values).size };
  }
  const counts = categories.map(name => {
    const group = taxonomy.find(g => g.name === name);
    const active = products.filter(p => p.category.equals(group._id)).length;
    return { name, active, remaining: 400 - active };
  });
  const unpublished = manifest.filter(row => !products.some(p => p.sku === row.sku && p.catalogKey === row.catalogKey));
  const investigate = Object.values(Object.groupBy(products.filter(normalizedModel), normalizedModel))
    .filter(group => group.length > 1).map(group => group.map(p => p.slug));
  console.log(JSON.stringify({ investigate, active: products.length, counts, checks, unpublished: unpublished.length }, null, 2));
} catch (error) {
  console.error('Read failed', error.name, error.code);
  process.exitCode = 1;
} finally {
  await client.close();
}
