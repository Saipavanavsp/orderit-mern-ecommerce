import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { env } from '../config/env.js';
import { commerce } from './commerce.js';

// Report discrepancies without guessing which physical inventory balance is correct.
export function reconcileStock() {
  return commerce(async () => {
    const held = await Order.aggregate([
      { $match: { status: 'pending', inventoryReserved: true, isPaid: false } },
      { $unwind: '$items' },
      { $group: { _id: '$items.product', units: { $sum: '$items.quantity' } } },
    ]);
    const expected = new Map(held.map(row => [String(row._id), row.units]));
    const products = await Product.find({ $or: [
      { _id: { $in: held.map(row => row._id) } }, { stock: { $lte: env.lowStockThreshold } },
      { reservedCount: { $gt: 0 } }, { inventoryAlert: { $exists: true } },
    ] }).select('name stock isActive reservedCount +inventoryAlert').lean();
    const admins = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
    const alerts = [];
    for (const p of products) {
      const units = expected.get(String(p._id)) || 0;
      const mismatch = units !== (p.reservedCount || 0);
      const reason = mismatch ? 'Expected ' + units + ' held, recorded ' + (p.reservedCount || 0)
        : p.isActive && p.stock <= env.lowStockThreshold ? (p.stock ? 'Low stock' : 'Sold out') : '';
      if (reason) alerts.push({ product: p._id, name: p.name, reason, available: p.stock });
      if (reason === (p.inventoryAlert || '') || !admins.length) continue;
      await Product.updateOne({ _id: p._id }, reason ? { $set: { inventoryAlert: reason } } : { $unset: { inventoryAlert: 1 } });
      if (reason) {
        await Notification.insertMany(admins.map(({ _id }) => ({
          user: _id, title: mismatch ? 'Stock hold discrepancy' : reason,
          message: p.name + ' / ' + reason + ' / ' + p.stock + ' available', link: '/inventory',
        })));
      }
    }
    return alerts;
  });
}
