import mongoose from 'mongoose';

/** Delivery log for payment alerts. One row per payment, so a payment can never be announced twice. */
const paymentEmailSchema = new mongoose.Schema(
  {
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true, unique: true },
    to: [{ type: String, trim: true }],
    subject: { type: String, default: '' },
    body: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'retrying', 'sent', 'failed', 'not_configured'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    nextAttemptAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true },
);

paymentEmailSchema.index({ status: 1, nextAttemptAt: 1 });

export default mongoose.model('PaymentEmail', paymentEmailSchema);
