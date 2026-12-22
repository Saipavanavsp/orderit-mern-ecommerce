import { z } from 'zod';
import { createHash } from 'node:crypto';
import { slugify } from '../utils/slugify.js';
import { targets } from './catalogTargets.js';
export const categories = Object.keys(targets);
const text = z.string().trim().min(1).max(300);
const web = z.string().url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}, 'Expected a public HTTPS reference');
const image = z.object({
  url: web, sourceUrl: web, creator: text, license: text, licenseUrl: web, alt: text,
}).strict().refine(row => {
  const url = new URL(row.licenseUrl);
  if (row.license === 'Licensed supplier') return url.hostname !== 'creativecommons.org';
  const cc = row.license.match(/^CC (BY|BY-SA) ([234]\.0)$/);
  const path = cc ? '/licenses/' + cc[1].toLowerCase() + '/' + cc[2] + '/' :
    row.license === 'CC0 1.0' ? '/publicdomain/zero/1.0/' : null;
  return path && url.hostname === 'creativecommons.org' && url.pathname === path;
}, 'Missing or unsupported reuse license');
const fields = z.object({
  legacySourceId: text.optional(),
  name: text.max(200), brand: text.max(60), manufacturer: text.optional(), modelName: text,
  modelNumber: text.optional(), category: z.enum(categories), subCategory: text.max(60),
  description: z.string().trim().min(10).max(5000), shortDescription: text.optional(), highlights: z.array(text.max(200)).max(10).optional(),
  tags: z.array(text.max(30)).max(20).optional(), colors: z.array(text).optional(), sizes: z.array(text).optional(),
  warranty: text.optional(), dimensions: text.optional(), weight: text.optional(), packageContents: z.array(text).optional(),
  specifications: z.array(z.object({ label: text.max(80), value: text }).strict()).min(1).max(40),
  price: z.number().int().positive(), stock: z.number().int().nonnegative(),
  mrp: z.number().int().positive().optional(), priceSourceUrl: web.optional(),
  manufacturerUrl: web.optional(), listingUrl: web, specificationUrl: web,
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = Date.parse(value);
    return Number.isFinite(date) && date <= Date.now() && new Date(date).toISOString().slice(0,10) === value;
  }),
  images: z.array(image).min(1).max(8),
}).strict().refine(row => Boolean(row.mrp) === Boolean(row.priceSourceUrl) &&
  (!row.mrp || (row.mrp >= row.price && row.price >= row.mrp * 0.05)), 'MRP requires a price source and valid discount');

export function prepare(rows) {
  const seen = new Set();
  function claim(key) {
    if (seen.has(key)) throw Error('Duplicate catalog identity ' + key);
    seen.add(key);
  }
  return z.array(fields).min(1).parse(rows).map(row => {
    const { legacySourceId, manufacturerUrl, listingUrl, specificationUrl, verifiedAt, priceSourceUrl, ...product } = row;
    const catalogKey = slugify(row.brand) + ':' + slugify(row.modelName);
    if (!slugify(row.brand) || !slugify(row.modelName) || !slugify(row.name)) throw Error('Invalid product slug');
    claim('model:' + catalogKey);
    claim('slug:' + slugify(row.name));
    if (row.modelNumber) claim('number:' + slugify(row.brand) + ':' + slugify(row.modelNumber));
    if (legacySourceId) claim('legacy:' + legacySourceId);
    const listing = new URL(listingUrl);
    claim('listing:' + listing.origin + listing.pathname.replace(/\/$/, ''));
    const sku = 'OI-' + createHash('sha256').update(catalogKey).digest('hex').slice(0,20).toUpperCase();
    const labels = new Set(row.specifications.map(s => s.label.toLowerCase()));
    if (labels.size !== row.specifications.length) throw Error('Duplicate specification for ' + row.name);
    return {
      ...product, catalogKey, sku, commerceMode: 'demo', currency: 'INR', mrp: row.mrp ?? row.price,
      shortDescription: row.shortDescription ?? row.description.slice(0, 300),
      tags: row.tags ?? [row.brand, row.modelName, row.subCategory].filter(s => s.length <= 30),
      source: { dataset: 'OrderIt reviewed catalog', sourceId: legacySourceId ?? sku, manufacturerUrl,
        specificationUrl, priceSourceUrl, listingUrl, verifiedAt, verification: 'reviewed',
        imageLicense: [...new Set(row.images.map(i => i.license))].join(', ') },
    };
  });
}

export function coverage(products) {
  const counts = Object.fromEntries(categories.map(category => [category, 0]));
  const subcategories = new Map();
  for (const row of products) {
    if (!categories.includes(row.category)) throw Error('Unexpected primary category');
    counts[row.category]++;
    const key = row.category + ' / ' + row.subCategory;
    subcategories.set(key, (subcategories.get(key) || 0) + 1);
  }
  const missing = categories.flatMap(category => targets[category]
    .map(sub => category + ' / ' + sub).filter(key => !subcategories.has(key)));
  const withinTwofoldSpread = categories.every(category => {
    const placements = targets[category].map(sub => subcategories.get(category + ' / ' + sub) || 0);
    return Math.min(...placements) >= 1 && Math.max(...placements) <= 2 * Math.min(...placements);
  });
  return { counts, missing, withinTwofoldSpread, subcategories: Object.fromEntries(subcategories),
    complete: !missing.length && categories.every(category => counts[category] === 400) };
}
