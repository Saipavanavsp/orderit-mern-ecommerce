import fs from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
const full = process.argv.includes('--catalog');
const cases = JSON.parse(fs.readFileSync(new URL(process.argv.includes('--expanded') && full ? './tests/search-v3.json' : full ? './tests/search-v2.json' : './tests/search-v1.json', import.meta.url)));
async function importCatalog() {
  const { Category } = await import('./models/Category.js');
  const { Brand } = await import('./models/Brand.js');
  const { Product } = await import('./models/Product.js');
  const { refreshVectors } = await import('./services/vectorIndex.js');
  const rows = JSON.parse(fs.readFileSync(new URL('./seed/data/products.json', import.meta.url)));
  const categories = new Map(), brands = new Map();
  const products = [];
  for (const row of rows) {
    if (!categories.has(row.category)) categories.set(row.category, await Category.create({ name: row.category }));
    if (!brands.has(row.brand)) brands.set(row.brand, await Brand.create({ name: row.brand }));
    products.push(await Product.create({ ...row, category: categories.get(row.category)._id, brand: brands.get(row.brand)._id }));
  }
  for (const [name, query] of [
    ['detail', Product.find({ slug: products[0].slug, isActive: true })],
    ['budget', Product.find({ category: products[0].category, isActive: true, price: { $lte: 50000 } }).sort({ price: 1 }).limit(12)],
    ['recent', Product.find({ isActive: true }).sort({ createdAt: -1 }).limit(12)],
  ]) {
    const { executionStats, queryPlanner } = await query.explain('executionStats');
    const plan = JSON.stringify(queryPlanner.winningPlan);
    console.log(name, { returned: executionStats.nReturned, examined: executionStats.totalDocsExamined,
      keys: executionStats.totalKeysExamined, scan: plan.includes('COLLSCAN'), sort: plan.includes('"SORT"') });
  }
  await refreshVectors();
  return { products };
}
const { connectTestDb, closeTestDb, createCatalog } = await import('./tests/helpers/setup.js');
const { naturalLanguageSearch } = await import('./services/nlSearch.service.js');
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.TEST_MONGO_URI = db.getUri().split('?')[0];
try {
  await connectTestDb('search_eval');
  const { products } = full ? await importCatalog() : await createCatalog();
  for (const mode of ['off', 'on']) {
    process.env.HYBRID_SEARCH = mode;
    await naturalLanguageSearch(cases[0].q);
    const totals = { precision: 0, recall: 0, mrr: 0, ndcg: 0, empty: 0, ms: 0 };
    for (const { q, ids } of cases) {
      const start = performance.now();
      const result = await naturalLanguageSearch(q, { limit: 2 });
      totals.ms += performance.now() - start;
      const hits = result.products.map(p => Number(ids.some(i => products[i].slug === p.slug)));
      if (full) console.log(mode, q, hits, result.products[0]?.name.slice(0, 35));
      const count = hits.reduce((a, b) => a+b, 0);
      const dcg = flags => flags.reduce((sum, h, i) => sum + h / Math.log2(i+2), 0);
      totals.precision += count / 2;
      totals.recall += count / ids.length;
      totals.mrr += count ? 1 / (hits.indexOf(1)+1) : 0;
      totals.ndcg += dcg(hits) / dcg(ids.slice(0,2).map(() => 1));
      totals.empty += Number(!hits.length);
    }
    for (const key of Object.keys(totals)) totals[key] /= cases.length;
    console.log(mode, totals);
  }
} finally {
  await closeTestDb();
  await db.stop();
}
