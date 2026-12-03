import mongoose from 'mongoose';

/** One row per phone that signed in to a mobile app, used to send push alerts. */
const deviceTokenSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    token: { type: String, required: true, unique: true, maxlength: 4096 },
    platform: { type: String, default: 'android', maxlength: 20 },
  },
  { timestamps: true },
);

export default mongoose.models.DeviceToken || mongoose.model('DeviceToken', deviceTokenSchema);
