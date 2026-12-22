import fs from 'node:fs';
import { coverage, prepare } from './catalog.js';

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const bundled = file => new URL('./data/' + file, import.meta.url);
const [action = 'audit', file] = process.argv.slice(2);
const rows = read(file || bundled('catalog-reviewed.json'));
if (action === 'audit') {
  const legacy = read(bundled('products.json'));
  const incoming = prepare(rows);
  const reviewed = coverage(incoming);
  const baseline = coverage(legacy);
  console.log(JSON.stringify({
    existing: baseline.counts, existingDistinctIds: new Set(legacy.map(p => p.source.sourceId)).size,
    existingWithVerificationDate: legacy.filter(p => p.source.verifiedAt).length,
    reviewed, reviewedStillRequired: Object.fromEntries(Object.entries(reviewed.counts).map(([k,n]) => [k,400-n])),
  }, null, 2));
} else {
  if (!['stage','publish'].includes(action)) throw Error('Expected audit, stage or publish');
  const uri = process.env.CATALOG_MONGO_URI;
  if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):[0-9]+\/orderit_catalog[a-z0-9_]*(\?replicaSet=[a-zA-Z0-9_-]+)?$/.test(uri || '')) {
    throw Error('Set CATALOG_MONGO_URI to a dedicated local orderit_catalog replica set database');
  }
  const { default: mongoose } = await import('mongoose');
  const { importCatalog } = await import('./importCatalog.js');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));
    console.log(await importCatalog(rows, { publish: action === 'publish' }));
  } finally {
    await mongoose.disconnect();
  }
}
