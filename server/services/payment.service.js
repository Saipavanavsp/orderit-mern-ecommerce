// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { commerce } from './commerce.js';
import { publishOrderChange } from './orderEvents.js';
import { Delivery, deliver, drain } from './delivery.js';
import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/tokens.js';
import { markOrderPaid } from './order.service.js';

let razorpay;
const getRazorpay = () => {
  if (!env.razorpay.keyId.startsWith('rzp_test_') || env.isTest) throw new Error('Sandbox credentials required');
  if (!razorpay) razorpay = new Razorpay({ key_id: env.razorpay.keyId, key_secret: env.razorpay.keySecret });
  return razorpay;
};

export const paymentMode = () => (env.razorpay.enabled ? 'razorpay' : 'simulation');

/** Razorpay signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret). */
export function computeSignature(providerOrderId, paymentId, secret) {
  return crypto.createHmac('sha256', secret).update(`${providerOrderId}|${paymentId}`).digest('hex');
}

export function verifySignature(providerOrderId, paymentId, signature, secret) {
  const expected = Buffer.from(computeSignature(providerOrderId, paymentId, secret), 'hex');
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const given = Buffer.from(String(signature || ''), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const secretFor = (provider) => (provider === 'razorpay' ? env.razorpay.keySecret : env.razorpay.simulationSecret);

async function loadPayableOrder(userId, orderId) {
  const order = await Order.findOne({ _id: orderId, user: userId }).populate({ path: 'user', select: 'name email phone' });
  if (!order) throw ApiError.notFound('Order not found');
  if (order.paymentMethod !== 'razorpay') throw ApiError.badRequest('This order is not an online payment order');
  if (order.expiresAt && order.expiresAt <= new Date()) throw ApiError.badRequest('Payment window expired');
  if (order.isPaid) throw ApiError.badRequest('This order is already paid');
  if (order.status === 'cancelled') throw ApiError.badRequest('This order was cancelled');
  return order;
}

export function getConfig() {
  return { mode: paymentMode(), keyId: env.razorpay.enabled ? env.razorpay.keyId : '', currency: 'INR' };
}

/** Step 1: create a provider order for the amount stored on our order (never trust client amounts). */
export async function createPaymentOrder(userId, orderId, gateway) {
  const order = await loadPayableOrder(userId, orderId);
  const amountPaise = Math.round(order.totalPrice * 100);
  const provider = paymentMode();
  const session = await Payment.findOne({ order: orderId, provider, status: 'created' });
  let providerOrderId = session?.providerOrderId;
  if (!session) {
    const lease = new Date(Date.now() + 60000);
    const sessionKey = provider + ':' + orderId;
    if (provider === 'razorpay') {
      const claimed = await Order.updateOne({
        _id: orderId, user: userId, status: 'pending', isPaid: false,
        $or: [{ gatewayLease: null }, { gatewayLease: { $lte: new Date() } }],
      }, { $set: { gatewayLease: lease } });
      if (!claimed.modifiedCount) throw new ApiError(409, 'Payment setup in progress. Retry shortly.');
    }
    try {
      const existing = await Payment.findOne({ sessionKey, status: 'created' });
      if (existing) providerOrderId = existing.providerOrderId;
      else {
        if (provider === 'razorpay') {
          try {
            const remote = await (gateway || getRazorpay()).orders.create({
              amount: amountPaise, currency: 'INR', receipt: order.orderNumber, notes: { orderId: String(order._id) },
            });
            if (!remote.id || remote.amount !== amountPaise || remote.currency !== 'INR') throw new Error('Gateway mismatch');
            providerOrderId = remote.id;
          } catch {
            throw new ApiError(502, 'Test payment gateway unavailable');
          }
        } else providerOrderId = 'sim_order_' + randomToken(8);
        await Payment.create({ sessionKey, order: order._id, user: userId, provider, providerOrderId, amount: order.totalPrice });
      }
    } catch (err) {
      if (err.code !== 11000) throw err;
      const winner = await Payment.findOne({ sessionKey, status: 'created' });
      if (!winner) throw new ApiError(409, 'Payment session closed');
      providerOrderId = winner.providerOrderId;
    } finally {
      if (provider === 'razorpay') await Order.updateOne({ _id: orderId, gatewayLease: lease }, { $unset: { gatewayLease: 1 } });
    }
    await loadPayableOrder(userId, orderId);
  }
  return {
    mode: provider,
    keyId: provider === 'razorpay' ? env.razorpay.keyId : '',
    providerOrderId,
    amount: amountPaise,
    currency: 'INR',
    orderNumber: order.orderNumber,
    prefill: { name: order.user.name, email: order.user.email, contact: order.user.phone || '' },
  };
}

/** Simulation-only: plays the role of the Razorpay checkout widget and returns a signed result. */
export const simulatePayment = (...args) => commerce(() => simulate(...args));
async function simulate(userId, { orderId, providerOrderId, outcome }) {
  if (paymentMode() !== 'simulation') throw ApiError.badRequest('Simulation is disabled when Razorpay keys are set');
  await loadPayableOrder(userId, orderId);
  const payment = await Payment.findOne({ order: orderId, user: userId, providerOrderId, status: 'created', provider: 'simulation' });
  if (!payment) throw ApiError.notFound('Payment session not found. Start the payment again.');
  if (outcome === 'failure') {
    payment.status = 'failed';
    payment.failureReason = 'Simulated failure (card declined)';
    await payment.save();
    return { status: 'failed', reason: payment.failureReason };
  }
  const paymentId = `sim_pay_${randomToken(8)}`;
  return {
    status: 'authorized',
    razorpayOrderId: providerOrderId,
    razorpayPaymentId: paymentId,
    razorpaySignature: computeSignature(providerOrderId, paymentId, env.razorpay.simulationSecret),
  };
}

/** Step 2 (PUT /orders/:id/pay): verify the signature server-side, then mark the order paid. */
export async function verifyAndPay(userId, orderId, { razorpayOrderId, razorpayPaymentId, razorpaySignature }, gateway) {
  const session = { user: userId, order: orderId, providerOrderId: razorpayOrderId, provider: paymentMode() };
  if (!verifySignature(razorpayOrderId, razorpayPaymentId, razorpaySignature, secretFor(session.provider))) {
    throw ApiError.badRequest('Payment verification failed');
  }
  if (session.provider === 'razorpay') {
    if (!await Payment.exists(session)) throw ApiError.badRequest('Unknown payment session');
    const entity = await (gateway || getRazorpay()).payments.fetch(razorpayPaymentId);
    if (entity.id !== razorpayPaymentId || entity.order_id !== razorpayOrderId) throw ApiError.badRequest('Payment mismatch');
    return applyCapture(entity);
  }
  return commerce(async () => {
    const payment = await Payment.findOne(session);
    if (!payment) throw ApiError.badRequest('Unknown payment session');
    return capture(payment, razorpayPaymentId);
  });
}

async function capture(payment, razorpayPaymentId) {
  if (payment.providerPaymentId === razorpayPaymentId && ['paid', 'refund_pending', 'refunded'].includes(payment.status)) {
    return Order.findById(payment.order);
  }
  if (payment.status !== 'created') throw ApiError.badRequest('Closed payment session');
  const order = await loadPayableOrder(payment.user, payment.order);
  if (payment.amount !== order.totalPrice) throw ApiError.badRequest('Payment amount mismatch');
  payment.status = 'paid';
  payment.providerPaymentId = razorpayPaymentId;
  await payment.save();
  return markOrderPaid(order, {
    provider: payment.provider,
    providerOrderId: payment.providerOrderId,
    paymentId: razorpayPaymentId,
  });
}

export async function webhook(req, res) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = req.get('x-razorpay-signature') || '';
  if (!secret || !env.razorpay.enabled || !Buffer.isBuffer(req.rawBody) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return res.sendStatus(401);
  }
  const expected = crypto.createHmac('sha256', secret).update(req.rawBody).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return res.sendStatus(401);
  let event;
  try {
    event = JSON.parse(req.rawBody.toString());
  } catch {
    return res.sendStatus(400);
  }
  if (event?.event === 'refund.processed') {
    const refund = event.payload?.refund?.entity;
    if (refund?.status !== 'processed' || refund.currency !== 'INR' ||
        typeof refund.payment_id !== 'string' || !refund.payment_id) return res.sendStatus(400);
    await receive({ kind: 'refund', paymentId: refund.payment_id, amount: refund.amount });
    return res.sendStatus(204);
  }
  if (event?.event !== 'payment.captured') return res.sendStatus(204);
  const p = event.payload?.payment?.entity;
  if (p?.currency !== 'INR' || p.status !== 'captured' || typeof p.id !== 'string' ||
      !p.id || typeof p.order_id !== 'string' || !p.order_id) return res.sendStatus(400);
  await receive({ kind: 'capture', paymentId: p.id, providerOrderId: p.order_id, amount: p.amount });
  return res.sendStatus(204);
}

async function consume(row) {
  const common = { amount: row.amount, currency: 'INR' };
  if (row.kind === 'refund') return applyRefund({ ...common, payment_id: row.paymentId, status: 'processed' });
  return applyCapture({ ...common, id: row.paymentId, order_id: row.providerOrderId, status: 'captured' });
}

async function receive(fields) {
  if (!Number.isSafeInteger(fields.amount) || fields.amount < 1) throw ApiError.badRequest('Invalid event amount');
  const id = crypto.createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  const row = await Delivery.findOneAndUpdate({ _id: id }, { $setOnInsert: fields },
    { upsert: true, returnDocument: 'after' });
  if (row.state === 'failed') throw new ApiError(409, 'Event requires review');
  await deliver(id, consume);
}

export const drainPayments = () => drain(['capture', 'refund'], consume);

async function applyRefund(refund) {
  if (refund.currency !== 'INR' || refund.status !== 'processed' || typeof refund.payment_id !== 'string') {
    throw ApiError.badRequest('Invalid refund');
  }
  await commerce(async () => {
    const payment = await Payment.findOne({ provider: 'razorpay', providerPaymentId: refund.payment_id });
    if (!payment || Math.round(payment.amount * 100) !== refund.amount) throw ApiError.badRequest('Unknown refund');
    if (payment.status === 'refunded') return;
    if (payment.status !== 'refund_pending') throw new ApiError(409, 'No pending refund');
    const order = await Order.findOne({ _id: payment.order, status: { $in: ['cancelled', 'returned'] }, paymentStatus: 'refund_pending' });
    if (!order) throw new ApiError(409, 'Order is not awaiting refund');
    order.paymentStatus = 'refunded';
    order.statusHistory.push({ status: order.status, note: 'Test refund confirmed by provider' });
    await order.save();
    publishOrderChange(order);
    payment.status = 'refunded';
    await payment.save();
  });
}

async function applyCapture(p) {
  if (p.status !== 'captured' || p.currency !== 'INR' || typeof p.id !== 'string' || !p.id ||
      typeof p.order_id !== 'string' || !p.order_id) throw new ApiError(409, 'Capture not confirmed');
  return commerce(async () => {
    const payment = await Payment.findOne({ provider: 'razorpay', providerOrderId: p.order_id });
    if (!payment || Math.round(payment.amount * 100) !== p.amount) throw ApiError.badRequest('Unknown capture');
    const order = await Order.findById(payment.order);
    if (!order || order.totalPrice !== payment.amount) throw ApiError.badRequest('Order amount mismatch');
    if (order.status === 'pending' && order.expiresAt && order.expiresAt <= new Date()) {
      // Let the normal sweep release inventory before reconciling the late capture.
      throw new ApiError(409, 'Waiting for inventory release');
    }
    if (order.status === 'cancelled' && !order.isPaid && ['created', 'failed'].includes(payment.status)) {
      payment.status = 'refund_pending';
      payment.providerPaymentId = p.id;
      order.isPaid = true;
      order.paidAt = new Date();
      order.paymentResult = { provider: 'razorpay', providerOrderId: p.order_id, paymentId: p.id };
      order.paymentStatus = 'refund_pending';
      order.statusHistory.push({ status: 'cancelled', note: 'Late capture awaiting test refund' });
      await payment.save();
      await order.save();
      publishOrderChange(order);
      return order;
    }
    return capture(payment, p.id);
  });
}

// A claim survives timeouts. Re-read the gateway before considering manual intervention.
export async function reconcilePayments(gateway) {
  if (!gateway && !env.razorpay.enabled) return;
  const adapter = gateway || getRazorpay();
  const due = await Payment.find({ provider: 'razorpay', $or: [
    { status: 'refund_pending' },
    { status: { $in: ['created', 'failed'] }, createdAt: { $gte: new Date(Date.now() - 86400000) } },
  ] }).sort({ checkedAt: 1, _id: 1 }).limit(25);
  let failures = 0;
  for (const row of due) {
    await Payment.updateOne({ _id: row._id }, { checkedAt: new Date() });
    try {
      if (row.status !== 'refund_pending') {
        const results = await adapter.orders.fetchPayments(row.providerOrderId);
        const paid = results.items.find(p => p.status === 'captured' && p.order_id === row.providerOrderId);
        if (paid) await applyCapture(paid);
        continue;
      }
      const id = row.providerPaymentId;
      const amount = Math.round(row.amount * 100);
      if (!id) throw new Error('Missing provider reference');
      const refunds = await adapter.payments.fetchMultipleRefund(id);
      if (refunds.items.length) {
        const completed = refunds.items.find(r => r.payment_id === id && r.amount === amount && r.status === 'processed');
        if (completed) await applyRefund(completed);
        continue;
      }
      const claim = await Payment.updateOne({ _id: row._id, status: 'refund_pending', refundClaimedAt: null },
        { $set: { refundClaimedAt: new Date() } });
      if (!claim.modifiedCount) continue;
      const result = await adapter.payments.refund(id, { amount, receipt: String(row._id) });
      if (result.payment_id === id && result.status === 'processed') await applyRefund(result);
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error('Payment reconciliation incomplete for ' + failures + ' sessions');
}

export async function listPaymentsForOrder(orderId) {
  return Payment.find({ order: orderId }).sort({ createdAt: -1 }).lean();
}
