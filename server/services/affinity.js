import mongoose from 'mongoose';
import { Order } from '../models/Order.js';

const schema = new mongoose.Schema({
  _id: String,
  builtAt: Date,
  popular: [String],
  pairs: [{ _id: false, base: String, candidate: String, weight: Number }],
});
export const Affinity = mongoose.model('Affinity', schema);

// Experimental item-item cosine similarity over binary paid buyer histories.
// Only aggregate weights with support from at least three different buyers persist.
export function learnAffinity(histories) {
  const frequencies = new Map();
  const pairs = new Map();
  for (const items of histories) {
    const ids = [...new Set(items.map(String))].slice(0, 30);
    for (const base of ids) {
      frequencies.set(base, (frequencies.get(base) || 0) + 1);
      if (!pairs.has(base)) pairs.set(base, new Map());
      const counts = pairs.get(base);
      for (const candidate of ids) {
        if (candidate !== base) counts.set(candidate, (counts.get(candidate) || 0) + 1);
      }
    }
  }
  const rows = [];
  for (const [base, neighbors] of pairs) {
    const related = [];
    for (const [candidate, common] of neighbors) {
      if (common < 3) continue;
      const weight = common / Math.sqrt(frequencies.get(base) * frequencies.get(candidate));
      related.push({ base, candidate, weight });
    }
    rows.push(...related.sort((a,b) => b.weight - a.weight).slice(0, 8));
  }
  return { pairs: rows.slice(0, 10000), popular: [...frequencies].filter(([, n]) => n >= 3)
    .sort((a,b) => b[1] - a[1]).slice(0, 30).map(([id]) => id) };
}

export async function rebuildAffinity() {
  const buyers = await Order.aggregate([
    { $match: { paymentStatus: 'paid', orderNumber: { $not: /^OIS/ }, paidAt: { $gte: new Date(Date.now() - 30 * 86400000) } } },
    { $sort: { paidAt: -1 } }, { $limit: 10000 },
    { $unwind: '$items' }, { $group: { _id: '$user', ids: { $addToSet: '$items.product' } } },
  ]);
  const snapshot = learnAffinity(buyers.map(b => b.ids));
  await Affinity.updateOne({ _id: 'recent' }, { $set: { ...snapshot, builtAt: new Date() } }, { upsert: true });
}

export const recentAffinity = () => Affinity.findOne({ _id: 'recent', builtAt: { $gte: new Date(Date.now() - 3600000) } }).lean();
