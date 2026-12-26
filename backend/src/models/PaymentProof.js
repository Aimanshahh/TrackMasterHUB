import mongoose from 'mongoose';

/** A screenshot proving a technician payment. Kept apart from the payment so lists stay light and access is checked per image. */
const paymentProofSchema = new mongoose.Schema(
  {
    /** Empty while the image is staged, filled in once the payment is recorded. */
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'TechnicianPayment', default: null, index: true },
    technician: { type: mongoose.Schema.Types.ObjectId, ref: 'Technician', required: true },
    name: { type: String, trim: true, maxlength: 160, default: 'proof' },
    mimeType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
    size: { type: Number, required: true },
    dataUrl: { type: String, required: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedByName: { type: String, default: '' },
  },
  { timestamps: true },
);

paymentProofSchema.methods.toApiJson = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    mimeType: this.mimeType,
    size: this.size,
    uploadedByName: this.uploadedByName ?? '',
    uploadedAt: this.createdAt?.toISOString?.() ?? null,
    url: `/api/technician-payments/proofs/${this._id}`,
  };
};

export default mongoose.model('PaymentProof', paymentProofSchema);
