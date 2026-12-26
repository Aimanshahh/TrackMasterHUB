import mongoose from 'mongoose';

export const PHOTO_LABELS = ['GPS device', 'Device installation', 'Wiring', 'SIM', 'Relay', 'Fuse', 'Before repair', 'After repair', 'Other'];

/**
 * One inspection photo. It carries the customer and vehicle so it shows on the customer profile and the vehicle
 * history without any lookup through the REDO. The picture is a small JPEG/PNG/WebP data URL (shrunk on the phone).
 */
const redoPhotoSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    installation: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', index: true },
    vehicleRegistration: { type: String, trim: true, maxlength: 60 },
    label: { type: String, enum: PHOTO_LABELS, default: 'Other' },
    name: { type: String, trim: true, maxlength: 120 },
    mimeType: { type: String, required: true },
    size: { type: Number },
    dataUrl: { type: String, required: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedByName: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: true },
);

redoPhotoSchema.methods.toApiJson = function () {
  return {
    id: this._id.toString(),
    jobId: this.job.toString(),
    label: this.label,
    name: this.name ?? '',
    url: `/api/redo/photos/${this._id}`,
    uploadedByName: this.uploadedByName ?? '',
    at: this.createdAt?.toISOString() ?? null,
  };
};

export default mongoose.model('RedoPhoto', redoPhotoSchema);
