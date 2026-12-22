// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    history: [{ _id: false, status: { type: String, required: true }, at: { type: Date, required: true } }],
    refundClaimedAt: Date,
    checkedAt: Date,
    sessionKey: String,
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: ['razorpay', 'simulation', 'cod'], required: true },
    providerOrderId: { type: String, default: '', index: true },
    providerPaymentId: { type: String, default: '' },
    amount: { type: Number, required: true, min: 0 }, // in rupees
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['created', 'paid', 'failed', 'refund_pending', 'refunded'], default: 'created' },
    failureReason: { type: String, default: '' },
  },
  { timestamps: true },
);

// Record only transitions, never signatures, provider payloads or customer details.
paymentSchema.pre('save', function recordTransition() {
  if ((this.isNew || this.isModified('status')) && this.history.at(-1)?.status !== this.status) {
    this.history.push({ status: this.status, at: new Date() });
  }
});

paymentSchema.statics.transitionMany = function transitionMany(filter, status) {
  return this.updateMany({ ...filter, $and: [{ status: { $ne: status } }] }, {
    $set: { status }, $push: { history: { status, at: new Date() } },
  }, { runValidators: true });
};

paymentSchema.index({ provider: 1, status: 1, checkedAt: 1 });
paymentSchema.index({ sessionKey: 1 }, { unique: true, partialFilterExpression: {
  status: 'created', sessionKey: { $type: 'string' },
} });

export const Payment = mongoose.model('Payment', paymentSchema);
export default Payment;
