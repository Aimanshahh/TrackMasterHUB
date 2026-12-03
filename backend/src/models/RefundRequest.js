import mongoose from 'mongoose';
import { makeReference } from '../utils/reference.js';
import { PAYMENT_METHODS } from './Payment.js';

export const REFUND_STATUSES = ['requested', 'approved', 'rejected'];

/**
 * A customer who wants their money back after an installation. Operations works out
 * what the company keeps (installation charge, removal charge, anything else) as
 * typed deduction lines; the rest goes back. Only the admin can approve it, and
 * approval is what actually creates the credit note and the refund on the invoice.
 */
const refundRequestSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    customerName: { type: String, trim: true, maxlength: 200 },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    invoiceReference: { type: String, trim: true },
    vehicle: { label: { type: String, trim: true }, registration: { type: String, trim: true } },
    /** Optional link to the removal job that goes with this refund. */
    removalJob: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
    removalReference: { type: String, trim: true },
    reason: { type: String, required: true, trim: true, minlength: 3, maxlength: 400 },
    /** Money the business held on the invoice when this was requested. */
    receivedAmount: { type: Number, required: true, min: 0 },
    deductions: [{ label: { type: String, required: true, trim: true, maxlength: 120 }, amount: { type: Number, required: true, min: 0.01 }, _id: false }],
    deductionsTotal: { type: Number, required: true, min: 0 },
    /** What goes back to the customer: received less the deductions. */
    refundAmount: { type: Number, required: true, min: 0 },
    method: { type: String, enum: PAYMENT_METHODS, default: 'cash' },
    status: { type: String, enum: REFUND_STATUSES, default: 'requested', index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestedByName: { type: String, trim: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decidedByName: { type: String, trim: true },
    decidedAt: { type: Date },
    decisionNote: { type: String, trim: true, maxlength: 400 },
    creditNote: { type: mongoose.Schema.Types.ObjectId, ref: 'InvoiceAdjustment' },
    refund: { type: mongoose.Schema.Types.ObjectId, ref: 'InvoiceAdjustment' },
    transactionRef: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: true },
);

refundRequestSchema.pre('validate', function (next) {
  if (!this.reference) this.reference = makeReference('RFQ');
  next();
});

refundRequestSchema.methods.toApiJson = function () {
  return {
    id: this._id.toString(),
    reference: this.reference,
    customer: { id: this.customer?._id ? this.customer._id.toString() : this.customer?.toString() ?? '', name: this.customerName ?? '' },
    invoice: { id: this.invoice?._id ? this.invoice._id.toString() : this.invoice?.toString() ?? '', reference: this.invoiceReference ?? '' },
    vehicle: { label: this.vehicle?.label ?? '', registration: this.vehicle?.registration ?? '' },
    removalReference: this.removalReference ?? '',
    reason: this.reason,
    receivedAmount: this.receivedAmount,
    deductions: (this.deductions ?? []).map((line) => ({ label: line.label, amount: line.amount })),
    deductionsTotal: this.deductionsTotal,
    refundAmount: this.refundAmount,
    method: this.method,
    status: this.status,
    requestedByName: this.requestedByName ?? '',
    decidedByName: this.decidedByName ?? '',
    decidedAt: this.decidedAt?.toISOString?.() ?? null,
    decisionNote: this.decisionNote ?? '',
    creditNoteId: this.creditNote?.toString?.() ?? null,
    refundId: this.refund?.toString?.() ?? null,
    createdAt: this.createdAt.toISOString(),
  };
};

export default mongoose.models.RefundRequest || mongoose.model('RefundRequest', refundRequestSchema);
