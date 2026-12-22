import mongoose from 'mongoose';

const activitySchema = new mongoose.Schema({
  _id: Date,
  counts: { type: Map, of: Number },
});
export const Activity = mongoose.model('Activity', activitySchema);

export function sinceDays(days) {
  const offset = 330 * 60000;
  const local = new Date(Date.now() + offset);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - offset - (days - 1) * 86400000);
}

// Fixed counters only. Never store raw queries, user identifiers or request bodies.
export function activity(req, res, next) {
  const path = req.path;
  const writes = req.method === 'POST';
  let key;
  if (writes && path === '/cart/items') key = 'cartAdds';
  else if (writes && /^\/wishlist\/[^/]+$/.test(path)) key = 'wishlistAdds';
  else if (writes && /^\/reviews\/[^/]+$/.test(path)) key = 'ratings';
  else if (writes && path === '/ai/chat') key = 'assistant';
  else if (writes && path === '/orders') key = 'checkoutResponses';
  else if (req.method === 'GET' && (path === '/ai/search' || (path === '/products' && req.query.search))) key = 'searches';
  else if (req.method === 'GET' && /^\/products\/(?!home$|suggestions$)[^/]+$/.test(path)) {
    key = req.query.via === 'recommendation' ? 'recommendedViews' : 'otherViews';
  }
  if (key) res.once('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      Activity.updateOne({ _id: sinceDays(1) }, { $inc: { ['counts.' + key]: 1 } }, { upsert: true })
        .catch(() => console.warn('Activity counter unavailable'));
    }
  });
  next();
}

export async function activityTotals({ days = 30 } = {}) {
  const rows = await Activity.find({ _id: { $gte: sinceDays(days) } }).lean();
  const totals = {};
  for (const row of rows) for (const [key, count] of Object.entries(row.counts || {})) totals[key] = (totals[key] || 0) + count;
  return totals;
}
