import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { slugify } from '../utils/slugify.js';

const directory = new URL('./data/', import.meta.url);
const read = name => JSON.parse(fs.readFileSync(new URL(name, directory), 'utf8'));
const legacy = new Map(read('products.json').map(row => [row.source.sourceId, row]));
const source = new URL('raw/candidates.json', directory);
const raw = fs.existsSync(source) ? read('raw/candidates.json') : {};
const queue = new Map();
function enqueue(asin, category, subCategory, candidate) {
  if (!/^[A-Z0-9]{10}$/.test(asin) || queue.has(asin)) return;
  const old = legacy.get(asin);
  const brand = old?.brand || candidate?.store;
  const model = candidate?.details?.['Item model number'];
  const match = brand && model ? slugify(brand) + ':' + slugify(model) : undefined;
  queue.set(asin, {
    asin, existing: Boolean(old), category, subCategory, brand, model,
    existingSlug: old ? slugify(old.name) : undefined,
    listingToCheck: 'https://www.amazon.com/dp/' + asin,
    verification: 'unverified', match,
  });
}
for (const [bucket, candidates] of Object.entries(raw)) {
  const [category, subCategory] = bucket.split('::');
  for (const candidate of candidates) enqueue(candidate.asin, category, subCategory, candidate);
}
for (const [asin, old] of legacy) enqueue(asin, old.category, old.subCategory);
const records = [...queue.values()];
const groups = Object.groupBy(records.filter(row => row.match), row => row.match);
const repeated = Object.values(groups).filter(group => group.length > 1);
for (const group of repeated) for (const record of group) record.possibleDuplicates = group.map(r => r.asin).filter(id => id !== record.asin);
const report = {
  total: records.length, existing: records.filter(row => row.existing).length,
  withModel: records.filter(row => row.model).length, repeatedModelGroups: repeated.length,
  byCategory: Object.fromEntries(Object.entries(Object.groupBy(records, row => row.category)).map(([name, rows]) => [name, rows.length])),
};
const json = JSON.stringify({ report, records }, null, 2);
fs.mkdirSync(new URL('raw/', directory), { recursive: true });
const file = 'raw/review-' + createHash('sha256').update(json).digest('hex').slice(0, 12) + '.json';
fs.writeFileSync(new URL(file, directory), json + '\n');
console.log(file, report);
