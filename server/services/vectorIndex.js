import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { Product } from '../models/Product.js';
import { describe, project } from './latent.js';

let current;
let building;
const vectors = new Map();

export async function refreshVectors() {
  if (building) return building;
  building = (async () => {
    // Sample across the whole catalog even when imports are grouped by category.
    const ids = await Product.find({ isActive: true }).sort({ _id: 1 }).select('_id').lean();
    const size = Math.min(ids.length, 500);
    const sample = Array.from({ length: size }, (_, i) => ids[Math.floor((i + 0.5) * ids.length / size)]._id);
    const products = await Product.find({ isActive: true, _id: { $in: sample } }).sort({ _id: 1 })
      .select('name subCategory tags description specifications').lean();
    if (products.length < 12) { current = undefined; return; }
    const texts = products.map(describe);
    const hash = createHash('sha256').update(JSON.stringify(texts)).digest('hex');
    if (current?.hash === hash) return;
    const model = await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../learn.js', import.meta.url), { workerData: texts });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => { if (code) reject(new Error('Index training stopped')); });
    });
    vectors.clear();
    current = { model, hash };
  })();
  try { await building; } finally { building = undefined; }
}

export function similarity(query) {
  if (!current) return null;
  const { model } = current;
  const q = project(query, model);
  if (!q.some(Boolean)) return null;
  return row => {
    const text = describe(row);
    const id = String(row._id);
    if (vectors.get(id)?.text !== text) {
      if (vectors.size >= 2400) vectors.delete(vectors.keys().next().value);
      vectors.set(id, { text, v: project(text, model) });
    }
    const { v } = vectors.get(id);
    return q.reduce((sum, x, i) => sum + x * v[i], 0);
  };
}
