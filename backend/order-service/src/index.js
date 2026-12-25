const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const express = require('express');
const mongoose = require('mongoose');
const { timingSafeEqual } = require('crypto');
const { createClient } = require('redis');
const logger = require('./utils/logger');
const Order = require('./models/Order');

const app = express();
const port = Number(process.env.PORT || 3001);
const redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
redis.on('error', err => logger.warn('Redis: ' + err.message));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function serviceAuthorized(req) {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN || '');
  const received = Buffer.from(req.get('x-service-token') || '');
  return expected.length >= 32 && received.length === expected.length && timingSafeEqual(received, expected);
}

app.use(express.json({ limit: '10kb' }));
app.get('/health', (_req, res) => res.json({ status: 'OK' }));
app.get('/ready', (_req, res) => {
  const ready = mongoose.connection.readyState === 1 && redis.isReady;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
});

async function processPaidOrder(orderId, paymentId) {
  const initial = await Order.findOne({ orderId });
  if (!initial) throw Object.assign(Error('Order not found'), { status: 404 });
  if (initial.paymentStatus !== 'PAID' || initial.razorpayPaymentId !== paymentId) {
    throw Object.assign(Error('Order payment is not confirmed'), { status: 409 });
  }

  let order = initial;
  if (initial.status === 'PENDING') {
    // Simulated fulfillment work. The database transition is conditional and safe to retry.
    await pause(2000);
    const failed = process.env.FAIL_PRODUCT && (initial.items?.length ? initial.items.some(item => item.product === process.env.FAIL_PRODUCT) : initial.product === process.env.FAIL_PRODUCT);
    const patch = failed
      ? { status: 'FAILED', failedAt: new Date(), error: 'Simulated processing failure' }
      : { status: 'PROCESSED', processedAt: new Date() };
    order = await Order.findOneAndUpdate(
      { orderId, status: 'PENDING', paymentStatus: 'PAID', razorpayPaymentId: paymentId },
      { $set: patch, $push: { timeline: { $each: [{
        at: new Date(), type: failed ? 'FULFILLMENT_FAILED' : 'FULFILLED',
        actor: 'order-service', message: failed ? 'Order processing failed' : 'Order processed successfully'
      }], $slice: -200 } } }, { new: true }
    ) || await Order.findOne({ orderId });
  }
  if (!['PROCESSED', 'FAILED'].includes(order.status)) {
    throw Object.assign(Error('Order is not ready for processing'), { status: 409 });
  }

  // Publish on every successful request. If the first HTTP response is lost, the gateway can
  // safely retry and restore the dashboard/notification event without changing terminal state.
  await redis.incr('orders:list:version').catch(err => logger.warn('Cache version update failed: ' + err.message));
  const event = order.status === 'FAILED' ? 'orderFailed' : 'orderProcessed';
  await redis.publish('order-updates', JSON.stringify({ event, order }));
  logger.info(`Order ${order.orderId} ${order.status}`);
  return order;
}

app.post('/internal/orders/:orderId/process', async (req, res) => {
  if (!serviceAuthorized(req)) return res.status(401).json({ success: false, error: 'Service authentication required' });
  const paymentId = req.body?.paymentId;
  if (typeof paymentId !== 'string' || !paymentId) {
    return res.status(400).json({ success: false, error: 'Payment reference is required' });
  }
  try {
    const order = await processPaidOrder(req.params.orderId, paymentId);
    return res.json({ success: true, order });
  } catch (err) {
    logger.error(`Order processing failed: ${err.message}`);
    return res.status(err.status || 503).json({ success: false, error: err.message });
  }
});

async function start() {
  if (!process.env.INTERNAL_SERVICE_TOKEN || process.env.INTERNAL_SERVICE_TOKEN.length < 32) {
    throw Error('INTERNAL_SERVICE_TOKEN must be set to at least 32 characters');
  }
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/order-management');
  await Order.init();
  await redis.connect();
  const server = app.listen(port, () => logger.info('Order Service listening on ' + port));
  async function shutdown() {
    server.close();
    if (redis.isOpen) await redis.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch(err => { logger.error(err.message); process.exit(1); });
