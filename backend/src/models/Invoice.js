import mongoose from 'mongoose';
import { makeReference } from '../utils/reference.js';
import { PACKAGE_KEYS, packageCatalog } from './Package.js';
import { invoiceFigures, paymentStateOf } from '../utils/invoiceMath.js';

export const INVOICE_STATUSES = ['draft', 'issued', 'cancelled'];
export const INVOICE_KINDS = ['installation', 'redo', 'removal', 'amc', 'other', 'consolidated'];
export const invoiceKindLabels = { installation: 'Installation', redo: 'Redo', removal: 'Removal', amc: 'AMC', other: 'Other', consolidated: 'Multi-vehicle' };
export const LINE_TYPES = ['installation', 'package', 'equipment', 'microphone', 'amc', 'other'];
export const lineTypeLabels = { installation: 'Installation', package: 'Package', equipment: 'Extra equipment', microphone: 'Microphone', amc: 'AMC', other: 'Other' };
export const PAYMENT_STATES = ['unpaid', 'partial', 'paid', 'overdue'];

/**
 * One invoice per installation. It is drafted with the amount the job was sold
 * at, then issued by the manager. Money never edits the invoice: payments are
 * appended as their own records and `paidAmount` is the running total, so a
 * partial payment is visible as history rather than overwriting a figure.
 */
const invoiceSchema = new mongoose.Schema(
  {
    reference: {
      type: String,
      required: true,
      unique: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true,
    },
    customerName: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    /** What the invoice bills for. Installation by default. */
    kind: { type: String, enum: INVOICE_KINDS, default: 'installation', index: true },
    /**
     * A consolidated invoice bills several vehicles of one customer under one number.
     * Each charge line names its vehicle; `amount` is the sum of every line.
     */
    consolidated: { type: Boolean, default: false, index: true },
    lines: [
      {
        _id: false,
        job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
        registration: { type: String, trim: true, maxlength: 60 },
        vehicleLabel: { type: String, trim: true, maxlength: 120 },
        type: { type: String, enum: LINE_TYPES, default: 'other' },
        description: { type: String, trim: true, maxlength: 200 },
        amount: { type: Number, min: 0.01 },
      },
    ],
    /** An invoice belongs to the installation it bills. */
    job: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Job',
      index: true,
    },
    jobReference: {
      type: String,
      trim: true,
    },
    vehicle: {
      label: { type: String, trim: true, maxlength: 120 },
      registration: { type: String, trim: true, maxlength: 60 },
    },
    packageKey: {
      type: String,
      enum: PACKAGE_KEYS,
      default: null,
    },
    /** Free-text package for custom invoices raised by hand. */
    packageLabel: { type: String, trim: true, maxlength: 120 },
    /** True when the manager typed the details in instead of billing an installation. */
    manual: { type: Boolean, default: false },
    /** The package rate at the time of sale, kept for audit. */
    listPrice: {
      type: Number,
      default: null,
    },
    /** Discount given off the price billed; `amount` is what remains payable after it. */
    discount: { type: Number, default: 0, min: 0 },
    discountReason: { type: String, trim: true, maxlength: 200, default: '' },
    amount: {
      type: Number,
      required: true,
      min: 0.01,
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    /** Total of the credit notes issued against this invoice. */
    creditedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    /** Total of the refunds paid out against this invoice. */
    refundedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    currency: {
      type: String,
      default: 'PKR',
    },
    status: {
      type: String,
      enum: INVOICE_STATUSES,
      default: 'draft',
      index: true,
    },
    dueDate: {
      type: Date,
    },
    issuedAt: {
      type: Date,
    },
    issuedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    paidAt: {
      type: Date,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    cancelledAt: {
      type: Date,
    },
    cancelReason: {
      type: String,
      trim: true,
      maxlength: 400,
    },
  },
  { timestamps: true },
);

invoiceSchema.pre('validate', function (next) {
  if (!this.reference) this.reference = makeReference('INV');
  next();
});

invoiceSchema.methods.balance = function () {
  return invoiceFigures(this).balance;
};

/** Payment state is derived, never typed in by staff. */
invoiceSchema.methods.paymentState = function () {
  return paymentStateOf(this);
};

invoiceSchema.methods.toApiJson = function () {
  const populated = (value) => Boolean(value && typeof value === 'object' && value._id);
  const figures = invoiceFigures(this);

  return {
    id: this._id.toString(),
    reference: this.reference,
    consolidated: Boolean(this.consolidated),
    lines: (this.lines ?? []).map((line) => ({
      jobId: line.job?.toString() ?? '',
      registration: line.registration ?? '',
      vehicleLabel: line.vehicleLabel ?? '',
      type: line.type,
      typeLabel: lineTypeLabels[line.type] ?? line.type,
      description: line.description ?? '',
      amount: line.amount,
    })),
    kind: this.kind ?? 'installation',
    kindLabel: invoiceKindLabels[this.kind ?? 'installation'],
    customer: populated(this.customer)
      ? { id: this.customer._id.toString(), name: this.customer.name, phone: this.customer.phone ?? '' }
      : { id: this.customer?.toString() ?? '', name: this.customerName ?? '', phone: '' },
    job: populated(this.job)
      ? { id: this.job._id.toString(), reference: this.job.reference, status: this.job.status }
      : { id: this.job?.toString() ?? '', reference: this.jobReference ?? '', status: '' },
    vehicle: {
      label: this.vehicle?.label ?? '',
      registration: this.vehicle?.registration ?? '',
    },
    packageKey: this.packageKey ?? null,
    packageName: this.packageKey ? packageCatalog[this.packageKey]?.name ?? this.packageKey : this.packageLabel ?? '',
    manual: Boolean(this.manual),
    listPrice: this.listPrice ?? null,
    amount: this.amount,
    discount: this.discount ?? 0,
    discountReason: this.discountReason ?? '',
    subtotal: Math.round((this.amount + (this.discount ?? 0)) * 100) / 100,
    paidAmount: Math.round(this.paidAmount * 100) / 100,
    creditedAmount: figures.credited,
    refundedAmount: figures.refunded,
    netAmount: figures.netAmount,
    netReceived: figures.netReceived,
    refundable: figures.refundable,
    creditable: figures.creditable,
    balance: figures.balance,
    currency: this.currency ?? 'PKR',
    status: this.status,
    paymentState: this.paymentState(),
    dueDate: this.dueDate?.toISOString() ?? null,
    issuedAt: this.issuedAt?.toISOString() ?? null,
    paidAt: this.paidAt?.toISOString() ?? null,
    notes: this.notes ?? '',
    createdAt: this.createdAt.toISOString(),
    updatedAt: this.updatedAt.toISOString(),
  };
};

export default mongoose.model('Invoice', invoiceSchema);
