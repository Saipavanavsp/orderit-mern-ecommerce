import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { afterCommit } from './commerce.js';
import { Order } from '../models/Order.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { sendOrderConfirmationEmail, sendOrderStatusEmail } from './email.service.js';

const schema = new mongoose.Schema({
  _id: String,
  kind: { type: String, enum: ['confirmation', 'status', 'capture', 'refund'], required: true },
  order: mongoose.Schema.Types.ObjectId,
  status: String,
  transport: { type: String, enum: ['smtp', 'console'] },
  providerOrderId: String,
  paymentId: String,
  amount: Number,
  attempts: { type: Number, default: 0 },
  state: { type: String, default: 'pending' },
  due: { type: Date, default: Date.now },
  lease: String,
  completed: Date,
}, { timestamps: true });
schema.index({ state: 1, due: 1 });
schema.index({ completed: 1 }, { expireAfterSeconds: 90 * 86400 });
export const Delivery = mongoose.model('Delivery', schema);

// Atomically lease a single effect. Expired leases are recoverable after process death.
export async function deliver(id, handler) {
  const lease = randomUUID();
  const row = await Delivery.findOneAndUpdate(
    { _id: id, state: 'pending', due: { $lte: new Date() } },
    { $inc: { attempts: 1 }, $set: { lease, due: new Date(Date.now() + 300000) } },
    { returnDocument: 'after' },
  );
  if (!row) return;
  try {
    await handler(row);
    await Delivery.updateOne({ _id: id, lease }, { $set: { state: 'done', completed: new Date() }, $unset: { lease: 1 } });
  } catch (error) {
    const state = row.attempts >= 12 ? 'failed' : 'pending';
    const due = new Date(Date.now() + Math.min(3600000, 5000 * 2 ** row.attempts));
    await Delivery.updateOne({ _id: id, lease }, { $set: { state, due }, $unset: { lease: 1 } });
    throw error;
  }
}

async function mail(row) {
  const order = await Order.findById(row.order).lean();
  if (!order || order.status !== row.status) return;
  const user = await User.findById(order.user).select('email name').lean();
  if (!user) return;
  const send = row.kind === 'confirmation' ? sendOrderConfirmationEmail : sendOrderStatusEmail;
  if (!await send(user, order, row._id)) throw new Error('Order mail unavailable');
}

export async function enqueueMail(order, kind) {
  const id = [kind, order._id, order.statusHistory.length].join('-');
  await Delivery.create({ _id: id, order: order._id, kind, transport: env.smtp.enabled ? "smtp" : "console", status: order.status });
  // A console transport never claims live SMTP work from a different process.
  if (!env.smtp.enabled) afterCommit(() => deliver(id, mail).catch(() => {}));
}

export async function drain(kinds, handler, filter = {}) {
  const rows = await Delivery.find({ ...filter, kind: { $in: kinds }, state: 'pending', due: { $lte: new Date() } })
    .sort({ due: 1 }).limit(50).select('_id').lean();
  let failures = 0;
  for (const row of rows) {
    try { await deliver(row._id, handler); } catch { failures++; }
  }
  if (failures) throw new Error('Delivery retry scheduled');
}

export async function drainMail() {
  // Older rows did not record a transport. Only SMTP workers may claim those.
  const transport = env.smtp.enabled ? { $in: ['smtp', null] } : 'console';
  await drain(['confirmation', 'status'], mail, { transport });
}
