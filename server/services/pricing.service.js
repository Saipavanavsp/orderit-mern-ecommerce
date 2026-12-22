// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { env } from '../config/env.js';
// Round positive decimal inputs once, then use integer paise through checkout.
export function paise(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid amount');
  if (value < 0.005) return 0;
  const [whole, fraction = ''] = String(value).split('.');
  const digits = fraction.padEnd(3, '0');
  const amount = Number(whole) * 100 + Number(digits.slice(0, 2)) + Number(digits[2] >= '5');
  if (!Number.isSafeInteger(amount) || value < 0) throw new RangeError('Invalid amount');
  return amount;
}

/** Single source of truth for cart/checkout totals (the client only displays these numbers). */
export function computeTotals(lines, discount = 0) {
  const subtotal = lines.reduce((sum, l) => sum + paise(l.price) * l.quantity, 0);
  const appliedDiscount = Math.min(paise(discount), subtotal);
  const taxable = subtotal - appliedDiscount;
  const rate = Math.round(env.pricing.taxRate * 10000);
  const tax = Number((BigInt(taxable) * BigInt(rate) + 5000n) / 10000n);
  const shipping = subtotal === 0 || taxable >= paise(env.pricing.freeShippingThreshold) ? 0 : paise(env.pricing.shippingFee);
  const total = taxable + tax + shipping;
  if (!Number.isSafeInteger(total)) throw new RangeError('Invalid total');
  return {
    subtotal: subtotal / 100,
    discount: appliedDiscount / 100,
    tax: tax / 100,
    taxRate: env.pricing.taxRate,
    shipping: shipping / 100,
    freeShippingThreshold: env.pricing.freeShippingThreshold,
    total: total / 100,
  };
}
