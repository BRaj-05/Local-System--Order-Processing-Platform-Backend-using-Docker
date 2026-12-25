const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  jobId: { type: String, required: true, unique: true },
  orderId: { type: String, required: true },
  userId: { type: String, required: true },
  recipient: String,
  status: { type: String, enum: ['QUEUED', 'RETRYING', 'SENT', 'FAILED'], default: 'QUEUED' },
  attempts: { type: Number, default: 0 },
  history: [{ at: Date, status: String, message: String }],
  messageId: String,
  sentAt: Date
}, { timestamps: true });
notificationSchema.index({ userId: 1, createdAt: -1 });
module.exports = mongoose.model('Notification', notificationSchema);
