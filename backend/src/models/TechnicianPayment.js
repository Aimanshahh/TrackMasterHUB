import mongoose from 'mongoose';
import { makeReference } from '../utils/reference.js';

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'easypaisa', 'jazzcash', 'cheque', 'other'];

export const PAYMENT_METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
  cheque: 'Cheque',
  other: 'Other',
};

/**
 * A payment made to a technician. Payments are separate transaction records:
 * they never edit or remove an earning, and the outstanding balance is always
 * earnings minus payments.
 */
const technicianPaymentSchema = new mongoose.Schema(
  {
    reference: {
      type: String,
      required: true,
      unique: true,
    },
    technician: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Technician',
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
    },
    paidAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    method: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'cash',
    },
    referenceNumber: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    remarks: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    /** account = a plain payment against the balance; individual = one installation; bulk = several, with rate slabs. */
    kind: { type: String, enum: ['account', 'individual', 'bulk'], default: 'account' },
    /** Pending payments reserve their installations but do not reduce the balance until they are paid. */
    status: { type: String, enum: ['pending', 'paid', 'cancelled'], default: 'paid', index: true },
    /** What this payment clears from the ledger: the earned amounts of its installations (the plain amount for account payments). */
    settles: { type: Number, min: 0 },
    requestId: { type: String, trim: true, maxlength: 80 },
    lines: [{
      _id: false,
      earning: { type: mongoose.Schema.Types.ObjectId, ref: 'TechnicianEarning' },
      job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
      registration: { type: String, default: '' },
      station: { type: String, default: '' },
      position: Number,
      earnedAmount: Number,
      rate: Number,
      overridden: { type: Boolean, default: false },
    }],
    slabs: [{ _id: false, from: Number, to: { type: Number, default: null }, rate: Number, remarks: { type: String, default: '' } }],
    installationTotal: { type: Number, default: 0 },
    additions: [{ _id: false, category: String, amount: Number, reason: String, addedByName: String, addedAt: Date }],
    deductions: [{ _id: false, category: String, amount: Number, reason: String, remarks: { type: String, default: '' }, addedByName: String, addedAt: Date }],
    additionsTotal: { type: Number, default: 0 },
    deductionsTotal: { type: Number, default: 0 },
    cancelledAt: { type: Date },
    cancelledByName: { type: String, default: '' },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    recordedByName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
  },
  { timestamps: true },
);

technicianPaymentSchema.index({ requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } });

technicianPaymentSchema.pre('validate', function (next) {
  if (!this.reference) this.reference = makeReference('PAY');
  next();
});

technicianPaymentSchema.methods.toApiJson = function () {
  return {
    id: this._id.toString(),
    reference: this.reference,
    technician: this.technician?.toString?.() ?? null,
    amount: this.amount,
    paidAt: this.paidAt?.toISOString?.() ?? null,
    method: this.method,
    methodLabel: PAYMENT_METHOD_LABELS[this.method] ?? this.method,
    referenceNumber: this.referenceNumber ?? '',
    remarks: this.remarks ?? '',
    kind: this.kind ?? 'account',
    status: this.status ?? 'paid',
    settles: this.settles ?? this.amount,
    installationTotal: this.installationTotal ?? 0,
    additionsTotal: this.additionsTotal ?? 0,
    deductionsTotal: this.deductionsTotal ?? 0,
    lines: (this.lines ?? []).map((l) => ({ earning: String(l.earning ?? ''), job: String(l.job ?? ''), registration: l.registration ?? '', station: l.station ?? '', position: l.position, earnedAmount: l.earnedAmount, rate: l.rate, overridden: Boolean(l.overridden) })),
    slabs: (this.slabs ?? []).map((l) => ({ from: l.from, to: l.to ?? null, rate: l.rate, remarks: l.remarks ?? '' })),
    additions: (this.additions ?? []).map((l) => ({ category: l.category, amount: l.amount, reason: l.reason, addedByName: l.addedByName, addedAt: l.addedAt?.toISOString?.() ?? null })),
    deductions: (this.deductions ?? []).map((l) => ({ category: l.category, amount: l.amount, reason: l.reason, remarks: l.remarks ?? '', addedByName: l.addedByName, addedAt: l.addedAt?.toISOString?.() ?? null })),
    recordedByName: this.recordedByName ?? '',
    createdAt: this.createdAt.toISOString(),
  };
};

export default mongoose.model('TechnicianPayment', technicianPaymentSchema);
