// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { Product } from '../models/Product.js';
import { ApiError } from '../utils/ApiError.js';
import { invalidate } from './cache.js';
import { afterCommit, transactional } from './commerce.js';

/**
 * Atomically decrements stock for every order line. Each update only succeeds when enough stock
 * remains ({ stock: { $gte: qty } }), so concurrent checkouts can never oversell. If any line fails,
 * the lines already decremented are rolled back (works without replica-set transactions).
 */
export async function reserveStock(items, held = false) {
  afterCommit(() => invalidate());
  const done = [];
  for (const item of items) {
    try {
      const res = await Product.updateOne(
        { _id: item.product, isActive: true, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity, [held ? 'reservedCount' : 'soldCount']: item.quantity } },
      );
      if (!res.modifiedCount) throw new ApiError(409, 'Insufficient stock for ' + item.name);
      done.push(item);
    } catch (err) {
      if (!transactional()) await releaseStock(done, held);
      throw err;
    }
  }
}

/** Restores stock (e.g. on cancellation) and reverses sold counts. */
export async function releaseStock(items, held = false) {
  afterCommit(() => invalidate());
  for (const item of items) {
    const field = held ? 'reservedCount' : 'soldCount';
    const result = await Product.updateOne(
      { _id: item.product, [field]: { $gte: item.quantity } },
      { $inc: { stock: item.quantity, [field]: -item.quantity } },
    );
    if (held && !result.modifiedCount) throw new ApiError(409, 'Stock hold missing');
  }
}

export async function commitStock(items) {
  afterCommit(() => invalidate());
  for (const item of items) {
    const result = await Product.updateOne(
      { _id: item.product, reservedCount: { $gte: item.quantity } },
      { $inc: { reservedCount: -item.quantity, soldCount: item.quantity } },
    );
    if (!result.modifiedCount) throw new ApiError(409, 'Stock hold missing');
  }
}

export async function assertAvailable(items) {
  const products = await Product.find({ _id: { $in: items.map((i) => i.product) } }).select('stock isActive name');
  const byId = new Map(products.map((p) => [String(p._id), p]));
  for (const item of items) {
    const p = byId.get(String(item.product));
    if (!p || !p.isActive) throw ApiError.badRequest(`"${item.name}" is no longer available`);
    if (p.stock < item.quantity) throw new ApiError(409, `Only ${p.stock} unit(s) of "${item.name}" left`);
  }
}
