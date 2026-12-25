const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  orderId: {
    type: String,
    required: true,
    unique: true
  },
  userId: {
    type: String,
    required: true
  },
  items: [{
    product: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, max: 10 },
    unitAmount: { type: Number, required: true, min: 1 }
  }],
  timeline: [{ at: { type: Date, default: Date.now }, type: { type: String }, actor: String, message: String }],
  paymentError: String,
  product: {
    type: String,
    required: true
  },
  quantity: {
    type: Number,
    required: true,
    min: 1
  },
  status: {
    type: String,
    required: true,
    enum: ['PAYMENT_PENDING', 'PAYMENT_FAILED', 'PENDING', 'PROCESSED', 'FAILED'],
    default: 'PAYMENT_PENDING'
  },
  paymentStatus: { type: String, enum: ['UNPAID', 'FAILED', 'PAID'], default: 'UNPAID', required: true },
  amountTotal: { type: Number, required: true, min: 1 },
  currency: { type: String, required: true, lowercase: true },
  razorpayOrderId: { type: String, index: true, sparse: true },
  razorpayPaymentId: { type: String, index: true, sparse: true },
  processedAt: {
    type: Date
  },
  failedAt: {
    type: Date
  },
  error: {
    type: String
  }
}, {
  timestamps: true
});

// Add indexes for common queries
orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ createdAt: -1 });

const Order = mongoose.model('Order', orderSchema);

module.exports = Order; 
