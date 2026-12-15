import mongoose from 'mongoose';

/**
 * A name operations or technicians use on the tracking portal while testing a device ("MAHAD2", "SKORANGIMIC").
 * A device that shows up under one of these names is still stock, not fitted to a customer's vehicle.
 */
const testNameSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    label: { type: String, trim: true, maxlength: 80, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model('TestName', testNameSchema);
