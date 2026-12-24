import mongoose from 'mongoose';
import { makeReference } from '../utils/reference.js';

export const COMPLAINT_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
  'pending_redo',
  'redo_scheduled',
  'redo_in_progress',
  'redo_review',
];

export const complaintStatusLabels = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  waiting_customer: 'Waiting for customer',
  resolved: 'Resolved',
  closed: 'Closed',
  pending_redo: 'Pending REDO scheduling',
  redo_scheduled: 'REDO scheduled',
  redo_in_progress: 'REDO in progress',
  redo_review: 'REDO report to review',
};

/** The ways Operations can fix a complaint without visiting the vehicle. */
export const RESOLUTION_METHODS = [
  'Device Restart', 'Device Reset', 'SIM Balance Recharge', 'SIM Package Renewal', 'SIM Reactivation', 'APN Configuration',
  'Server Reconnection', 'Device Configuration', 'GPS Tracking Platform Correction', 'Alert Configuration',
  'Remote Troubleshooting', 'Wiring Guidance', 'Other',
];

const historySchema = new mongoose.Schema(
  {
    status: { type: String, trim: true },
    note: { type: String, trim: true, maxlength: 1000 },
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, trim: true, maxlength: 120 },
  },
  { _id: false },
);

const complaintSchema = new mongoose.Schema(
  {
    reference: {
      type: String,
      required: true,
      unique: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
    },
    customerName: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 60,
    },
    /** The vehicle (installation job) this complaint is about. */
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', index: true },
    vehicleRegistration: { type: String, trim: true, maxlength: 60 },
    vehicleLabel: { type: String, trim: true, maxlength: 120 },
    createdByName: { type: String, trim: true, maxlength: 120 },
    resolutionMethod: { type: String, enum: [...RESOLUTION_METHODS, 'REDO / Physical Inspection', ''], default: '' },
    resolutionRemarks: { type: String, trim: true, maxlength: 2000 },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedByName: { type: String, trim: true, maxlength: 120 },
    resolvedAt: { type: Date },
    /** Set when Operations pushed this complaint for a physical visit. */
    redo: {
      job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
      reason: { type: String, trim: true, maxlength: 500 },
      pushedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      pushedByName: { type: String, trim: true, maxlength: 120 },
      pushedAt: { type: Date },
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 3000,
    },
    category: {
      type: String,
      trim: true,
      maxlength: 80,
      default: 'General',
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
    },
    status: {
      type: String,
      enum: COMPLAINT_STATUSES,
      default: 'open',
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    resolution: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    history: {
      type: [historySchema],
      default: [],
    },
  },
  { timestamps: true },
);

complaintSchema.pre('validate', function (next) {
  if (!this.reference) this.reference = makeReference('CMP');
  next();
});

complaintSchema.methods.toApiJson = function () {
  return {
    id: this._id.toString(),
    reference: this.reference,
    customer: this.customer?.toString() ?? null,
    customerName: this.customerName ?? '',
    phone: this.phone ?? '',
    title: this.title,
    description: this.description ?? '',
    category: this.category,
    priority: this.priority,
    status: this.status,
    statusLabel: complaintStatusLabels[this.status] ?? this.status,
    assignedTo: this.assignedTo?.name
      ? { id: this.assignedTo._id.toString(), name: this.assignedTo.name }
      : this.assignedTo?.toString() ?? null,
    createdBy: this.createdBy?.name
      ? { id: this.createdBy._id.toString(), name: this.createdBy.name }
      : this.createdBy?.toString() ?? null,
    resolution: this.resolution ?? '',
    jobId: this.job?.toString() ?? null,
    vehicleRegistration: this.vehicleRegistration ?? '',
    vehicleLabel: this.vehicleLabel ?? '',
    createdByName: this.createdByName ?? '',
    resolutionMethod: this.resolutionMethod ?? '',
    resolutionRemarks: this.resolutionRemarks ?? '',
    resolvedByName: this.resolvedByName ?? '',
    resolvedAt: this.resolvedAt?.toISOString() ?? null,
    redo: this.redo?.job ? {
      jobId: this.redo.job.toString(), reason: this.redo.reason ?? '', pushedByName: this.redo.pushedByName ?? '', pushedAt: this.redo.pushedAt?.toISOString() ?? null,
    } : null,
    history: (this.history ?? []).map((entry) => ({
      status: entry.status,
      statusLabel: complaintStatusLabels[entry.status] ?? entry.status,
      note: entry.note ?? '',
      byName: entry.byName ?? '',
      at: entry.at?.toISOString(),
    })),
    createdAt: this.createdAt.toISOString(),
    updatedAt: this.updatedAt.toISOString(),
  };
};

export default mongoose.model('Complaint', complaintSchema);
