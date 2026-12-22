// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { commerce, transactional } from './commerce.js';
import { publishOrderChange } from './orderEvents.js';
import crypto from 'node:crypto';
import { Order } from '../models/Order.js';
import { User } from '../models/User.js';
import { Cart } from '../models/Cart.js';
import { Payment } from '../models/Payment.js';
import { ApiError } from '../utils/ApiError.js';
import { escapeRegex, formatINR } from '../utils/format.js';
import { buildCartView } from './cart.service.js';
import { computeTotals } from './pricing.service.js';
import { redeemCoupon, releaseCoupon, validateCoupon } from './coupon.service.js';
import { assertAvailable, commitStock, releaseStock, reserveStock } from './inventory.service.js';
import { enqueueMail } from './delivery.js';
import { notify } from './notification.service.js';

// Direct shipment and delivery remain available to existing clients.
export const TRANSITIONS = {
  pending: ['processing', 'cancelled'],
  processing: ['packed', 'shipped', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  cancellation_requested: ['cancelled', 'packed'],
  shipped: ['out_for_delivery', 'delivered'],
  out_for_delivery: ['delivered'],
  delivered: [],
  return_requested: ['returned', 'delivered'],
  returned: [],
  cancelled: [],
};

function generateOrderNumber() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `OI${ymd}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function resolveAddress(user, { addressId, shippingAddress }) {
  if (addressId) {
    const saved = user.addresses.id(addressId);
    if (!saved) throw ApiError.badRequest('Selected address not found');
    const { fullName, phone, line1, line2, city, state, postalCode, country } = saved;
    return { fullName, phone, line1, line2, city, state, postalCode, country };
  }
  return shippingAddress;
}

export function createOrder(userId, input) {
  let attempts = 0;
  return commerce(() => checkout(userId, input, attempts++ > 0));
}

async function checkout(userId, input, retry) {
  const checkoutDigest = input.checkoutKey && crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
  if (input.checkoutKey) {
    const prior = await Order.findOne({ user: userId, checkoutKey: input.checkoutKey }).select('+checkoutDigest');
    if (prior) {
      if (prior.checkoutDigest && prior.checkoutDigest !== checkoutDigest) {
        throw new ApiError(409, 'This checkout key was used with different order details');
      }
      return Order.findById(prior._id);
    }
  }
  const user = await User.findById(userId);
  const cart = await Cart.findOne({ user: userId });
  if (!cart || !cart.items.length) throw ApiError.badRequest('Your cart is empty');
  const view = await buildCartView(cart, userId);
  if (view.hasUnavailableItems) {
    if (retry) throw new ApiError(409, 'Cart availability changed during checkout');
    throw ApiError.badRequest('Some items in your cart are unavailable. Please review your cart.');
  }

  const items = view.items.map((i) => ({
    product: i.product._id,
    sku: i.product.sku,
    name: i.product.name,
    slug: i.product.slug,
    image: i.product.image,
    brand: i.product.brand,
    price: i.price,
    quantity: i.quantity,
  }));
  await assertAvailable(items);

  let discount = 0;
  let couponCode = '';
  if (cart.couponCode) {
    const subtotal = computeTotals(items).subtotal;
    ({ discount } = await validateCoupon(cart.couponCode, userId, subtotal)); // re-validated server side
    couponCode = cart.couponCode;
  }
  const totals = computeTotals(items, discount);
  const shippingAddress = resolveAddress(user, input);

  if (input.saveAddress && input.shippingAddress && user.addresses.length < 10) {
    user.addresses.push({ ...input.shippingAddress, isDefault: user.addresses.length === 0 });
    await user.save();
  }

  const isCod = input.paymentMethod === 'cod';
  const risk = await assessRisk(userId, totals.total);
  await reserveStock(items, !isCod);
  if (couponCode) {
    try {
      await redeemCoupon(couponCode, userId);
    } catch (err) {
      if (!transactional()) await releaseStock(items, !isCod);
      throw err;
    }
  }

  let order;
  for (let attempt = 0; attempt < 3 && !order; attempt += 1) {
    try {
      order = await Order.create({
        risk,
        orderNumber: generateOrderNumber(),
        user: userId,
        items,
        shippingAddress,
        paymentMethod: input.paymentMethod,
        itemsPrice: totals.subtotal,
        discount: totals.discount,
        couponCode,
        taxPrice: totals.tax,
        shippingPrice: totals.shipping,
        totalPrice: totals.total,
        status: isCod ? 'processing' : 'pending',
        statusHistory: [
          { status: 'pending', note: 'Order placed' },
          ...(isCod ? [{ status: 'processing', note: 'Cash on delivery order confirmed' }] : []),
        ],
        inventoryReserved: true,
        checkoutKey: input.checkoutKey,
        checkoutDigest,
        expiresAt: isCod ? undefined : new Date(Date.now() + 60000 * (Number(process.env.RESERVATION_MINUTES) > 0 ? Number(process.env.RESERVATION_MINUTES) : 15)),
        paymentResult: { provider: isCod ? 'cod' : '' },
      });
    } catch (err) {
      if (transactional()) throw err;
      if (err?.code !== 11000 || attempt === 2) {
        await releaseStock(items, !isCod);
        if (couponCode) await releaseCoupon(couponCode, userId);
        throw err;
      }
    }
  }

  cart.items = [];
  cart.couponCode = '';
  await cart.save();

  if (isCod) {
    await Payment.create({ order: order._id, user: userId, provider: 'cod', amount: order.totalPrice, status: 'created' });
    await enqueueMail(order, 'confirmation');
  }
  await notify(userId, {
    type: 'order',
    title: `Order ${order.orderNumber} placed`,
    message: isCod
      ? `Your order of ${formatINR(order.totalPrice)} is confirmed. Pay on delivery.`
      : `Complete the payment of ${formatINR(order.totalPrice)} to confirm your order.`,
    link: `/orders/${order._id}`,
  });
  return Order.findById(order._id);
}

async function assessRisk(user, total) {
  const recent = { user, createdAt: { $gte: new Date(Date.now() - 600000) } };
  const reasons = [];
  let score = 0;
  if (total >= (Number(process.env.REVIEW_AMOUNT_INR) || 100000)) {
    score += 40;
    reasons.push('Large order value');
  }
  if (await Order.countDocuments(recent) >= 3) {
    score += 35;
    reasons.push('Fourth or later order in ten minutes');
  }
  if (await Payment.countDocuments({ ...recent, status: 'failed', failureReason: { $ne: '' } }) >= 3) {
    score += 25;
    reasons.push('Three or more payment failures in ten minutes');
  }
  return { score, reasons, level: score >= 60 ? 'high' : score ? 'medium' : 'low',
    decision: score ? 'open' : 'unflagged' };
}

export async function reviewRisk(id, decision, reviewer) {
  if (!['cleared', 'flagged'].includes(decision)) throw ApiError.badRequest('Invalid decision');
  const result = await Order.updateOne({ _id: id, 'risk.decision': 'open' },
    { $set: { 'risk.decision': decision, 'risk.reviewer': reviewer, 'risk.reviewedAt': new Date() } });
  if (!result.modifiedCount) throw new ApiError(409, 'No open review');
}

/** Called after a verified online payment. */
export async function markOrderPaid(order, { provider, providerOrderId, paymentId }) {
  if (!order.inventoryReserved) await reserveStock(order.items);
  if (order.expiresAt) await commitStock(order.items);
  order.expiresAt = undefined;
  order.isPaid = true;
  order.paidAt = new Date();
  order.paymentStatus = 'paid';
  order.inventoryReserved = true;
  order.status = 'processing';
  order.statusHistory.push({ status: 'processing', note: `Payment received via ${provider}` });
  order.paymentResult = { provider, providerOrderId, paymentId };
  await order.save();
  publishOrderChange(order);
  await enqueueMail(order, 'confirmation');
  await notify(order.user, {
    type: 'payment',
    title: 'Payment successful',
    message: `We received ${formatINR(order.totalPrice)} for order ${order.orderNumber}.`,
    link: `/orders/${order._id}`,
  });
  return order;
}

async function applyCancellation(order, { reason, by }) {
  const held = Boolean(order.expiresAt);
  order.expiresAt = undefined;
  if (order.inventoryReserved) {
    await releaseStock(order.items, held);
    order.inventoryReserved = false;
  }
  if (order.couponCode) await releaseCoupon(order.couponCode, order.user);
  if (order.isPaid) order.paymentStatus = order.paymentResult?.provider === 'razorpay' ? 'refund_pending' : 'refunded';
  else if (order.paymentStatus === 'pending') order.paymentStatus = 'failed';
  order.status = 'cancelled';
  order.cancelledAt = new Date();
  order.cancelReason = reason || '';
  order.statusHistory.push({ status: 'cancelled', note: reason || 'Order cancelled', by });
  await Payment.transitionMany({ order: order._id, status: 'created' }, 'failed');
  if (order.isPaid) {
    await Payment.transitionMany({ order: order._id, status: 'paid' }, order.paymentStatus);
  }
}

export const cancelMyOrder = (...args) => commerce(() => cancelMyOrderInternal(...args));
async function cancelMyOrderInternal(userId, orderId, reason) {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw ApiError.notFound('Order not found');
  if (!order.isCancellable) throw ApiError.badRequest(`Orders that are ${order.status} cannot be cancelled`);
  if (order.status === 'packed') {
    order.status = 'cancellation_requested';
    order.statusHistory.push({ status: order.status, by: userId, note: reason || 'Cancellation requested' });
    await order.save();
    publishOrderChange(order);
    return order;
  }
  await applyCancellation(order, { reason: reason || 'Cancelled by customer', by: userId });
  await order.save();
  publishOrderChange(order);
  await notify(userId, { type: 'order', title: 'Order cancelled', message: `Order ${order.orderNumber} was cancelled.`, link: `/orders/${order._id}` });
  return order;
}

export const requestReturn = (user, id) => commerce(async () => {
  const order = await Order.findOne({ _id: id, user });
  if (!order) throw ApiError.notFound('Order not found');
  if (!order.canReturn) throw ApiError.badRequest('Return unavailable');
  order.status = 'return_requested';
  order.statusHistory.push({ status: order.status, by: user, note: 'Return requested by customer' });
  await order.save();
  publishOrderChange(order);
  return order;
});

export async function listMyOrders(userId, { page, limit, status }) {
  const filter = { user: userId };
  if (status && status !== 'all') filter.status = status;
  const [items, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Order.countDocuments(filter),
  ]);
  return { items, total };
}

export async function getOrder(orderId, { userId, isAdmin }) {
  const filter = { _id: orderId };
  if (!isAdmin) filter.user = userId;
  const order = await Order.findOne(filter).select(isAdmin ? '+risk' : '-risk').populate({ path: 'user', select: 'name email phone' });
  if (!order) throw ApiError.notFound('Order not found');
  return order;
}

export async function expireReservations(now = new Date()) {
  const filter = { status: 'pending', expiresAt: { $lte: now }, isPaid: false };
  const due = await Order.find(filter).sort({ expiresAt: 1 }).limit(100).select('_id');
  for (const row of due) {
    await commerce(async () => {
      const order = await Order.findOne({ ...filter, _id: row._id });
      if (!order) return;
      await applyCancellation(order, { reason: 'Payment window expired' });
      await order.save();
      publishOrderChange(order);
    });
  }
}

// ---------- Admin ----------
export async function adminListOrders({ review, page, limit, status, paymentStatus, paymentMethod, search, from, to }) {
  const filter = {};
  if (status && status !== 'all') filter.status = status;
  if (review === 'open') filter['risk.decision'] = 'open';
  if (paymentStatus && paymentStatus !== 'all') filter.paymentStatus = paymentStatus;
  if (paymentMethod) filter.paymentMethod = paymentMethod;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lte = to;
  }
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    const users = await User.find({ $or: [{ email: re }, { name: re }] }).select('_id').lean();
    filter.$or = [{ orderNumber: re }, { user: { $in: users.map((u) => u._id) } }];
  }
  const [items, total, statusCounts] = await Promise.all([
    Order.find(filter).select('+risk')
      .populate({ path: 'user', select: 'name email' })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
    Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  return { items, total, statusCounts: Object.fromEntries(statusCounts.map((s) => [s._id, s.count])) };
}

export const adminUpdateStatus = (...args) => commerce(() => adminUpdateStatusInternal(...args));
async function adminUpdateStatusInternal(orderId, { status, note, trackingNumber }, adminId) {
  const order = await Order.findById(orderId);
  if (!order) throw ApiError.notFound('Order not found');
  if (!TRANSITIONS[order.status].includes(status)) {
    throw ApiError.badRequest(`Cannot change status from ${order.status} to ${status}`);
  }
  if (status === 'processing' && order.paymentMethod === 'razorpay' && !order.isPaid) {
    throw ApiError.badRequest('Online orders can be processed only after payment');
  }

  if (status === 'cancelled') {
    await applyCancellation(order, { reason: note || 'Cancelled by store', by: adminId });
  } else {
    const previous = order.status;
    order.status = status;
    order.statusHistory.push({ status, note: note || '', by: adminId });
    if (trackingNumber) order.trackingNumber = trackingNumber;
    if (status === 'returned') {
      if (order.inventoryReserved) await releaseStock(order.items);
      order.inventoryReserved = false;
      if (order.isPaid) {
        order.paymentStatus = order.paymentResult?.provider === 'razorpay' ? 'refund_pending' : 'refunded';
        await Payment.transitionMany({ order: order._id, status: 'paid' }, order.paymentStatus);
      }
    }
    if (status === 'delivered' && previous !== 'return_requested') {
      order.deliveredAt = new Date();
      if (order.paymentMethod === 'cod' && !order.isPaid) {
        order.isPaid = true;
        order.paidAt = new Date();
        order.paymentStatus = 'paid';
        await Payment.transitionMany({ order: order._id, provider: 'cod' }, 'paid');
      }
    }
  }
  await order.save();
  publishOrderChange(order);

  await enqueueMail(order, 'status');
  await notify(order.user, {
    type: 'order',
    title: `Order ${order.status}`,
    message: `Your order ${order.orderNumber} is now ${order.status}.`,
    link: `/orders/${order._id}`,
  });
  return order;
}
