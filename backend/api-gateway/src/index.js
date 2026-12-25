const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const express = require('express');
const cors = require('cors');
const { createServer } = require('http');
const { randomUUID, createHmac, timingSafeEqual } = require('crypto');
const jwt = require('jsonwebtoken');
const Razorpay = require('razorpay');
const { Server } = require('socket.io');
const { createClient } = require('redis');
const mongoose = require('mongoose');
const logger = require('./utils/logger');
const connectDB = require('./config/db');
const Order = require('./models/Order');
const User = require('./models/User');
const catalog = require('./config/catalog');
const priceCart = require('./services/priceCart');
const requireAuth = require('./middleware/requireAuth');

const app = express(), server = createServer(app);
const origin = process.env.CLIENT_ORIGIN || 'http://localhost:3001';
const io = new Server(server, { cors: { origin, methods: ['GET', 'POST'] } });
app.set('io', io);
const port = Number(process.env.PORT || 4000);
const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
  ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }) : null;
const redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379', socket: { connectTimeout: 3000 } });
redis.on('error', err => logger.warn('Redis: ' + err.message));
const sub = redis.duplicate();
sub.on('error', err => logger.warn('Redis subscriber: ' + err.message));
const orderServiceUrl = process.env.ORDER_SERVICE_URL || 'http://localhost:3001';

app.disable('x-powered-by');
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.set('X-Request-ID', req.requestId);
  res.set('X-Content-Type-Options', 'nosniff');
  const started = Date.now();
  res.on('finish', () => logger.info('HTTP request', {
    requestId: req.requestId, method: req.method, path: req.path,
    status: res.statusCode, durationMs: Date.now() - started
  }));
  next();
});
app.use(cors({ origin, exposedHeaders: ['X-Cache', 'X-Request-ID'] }));
function safeHexEqual(expectedHex, actualHex) {
  if (typeof expectedHex !== 'string' || typeof actualHex !== 'string' || !/^[a-f\d]{64}$/i.test(actualHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex'), actual = Buffer.from(actualHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function recordCapturedPayment({ orderId, gatewayOrderId, paymentId, amount, currency }) {
  const existing = await Order.findOne({ orderId, razorpayOrderId: gatewayOrderId });
  if (!existing) throw Error('Local order and Razorpay order do not match');
  if (existing.amountTotal !== amount || existing.currency !== String(currency).toLowerCase()) {
    throw Error('Payment amount or currency does not match local order');
  }
  if (existing.paymentStatus === 'PAID' && existing.razorpayPaymentId !== paymentId) {
    throw Error('This order was already paid by a different payment');
  }
  const order = await Order.findOneAndUpdate(
    { orderId, razorpayOrderId: gatewayOrderId, paymentStatus: { $in: ['UNPAID', 'FAILED'] } },
    { $set: { paymentError: null, paymentStatus: 'PAID', status: 'PENDING', razorpayPaymentId: paymentId },
      $push: { timeline: { $each: [{ at: new Date(), type: 'PAYMENT_CAPTURED', actor: 'payment-service', message: 'Payment captured and verified' }], $slice: -200 } } }, { new: true }
  );
  const paidOrder = order || await Order.findOne({ orderId, razorpayOrderId: gatewayOrderId, paymentStatus: 'PAID', razorpayPaymentId: paymentId });
  if (!paidOrder) throw Error('Order is not in a payable state');
  await invalidate();
  return processOrder(orderId, paymentId);
}

async function processOrder(orderId, paymentId) {
  const response = await fetch(`${orderServiceUrl}/internal/orders/${encodeURIComponent(orderId)}/process`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-service-token': process.env.INTERNAL_SERVICE_TOKEN },
    body: JSON.stringify({ paymentId }),
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || `Order service returned ${response.status}`);
  return result.order;
}

// Verify Razorpay webhook HMAC over raw bytes before JSON parsing.
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!razorpay || !process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).send('Razorpay webhook is not configured');
  const signature = req.get('x-razorpay-signature');
  const expected = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(req.body).digest('hex');
  if (!safeHexEqual(expected, signature)) return res.status(400).send('Invalid webhook signature');
  try {
    const event = JSON.parse(req.body.toString('utf8'));
    if (!['payment.captured', 'payment.failed'].includes(event.event)) return res.json({ received: true });
    const payment = event.payload?.payment?.entity;
    if (!payment?.order_id || !payment?.id || !['captured', 'failed'].includes(payment.status)) return res.status(400).send('Invalid captured payment payload');
    const order = await Order.findOne({ razorpayOrderId: payment.order_id });
    if (!order) return res.status(404).send('Order not found');
    if (event.event === 'payment.failed') await recordPaymentFailure(order, payment);
    else await recordCapturedPayment({ orderId: order.orderId, gatewayOrderId: payment.order_id,
      paymentId: payment.id, amount: payment.amount, currency: payment.currency });
    return res.json({ received: true });
  } catch (err) {
    logger.error('Razorpay webhook handling failed: ' + err.message);
    return res.status(500).send('Payment received; order processing will be retried');
  }
});
app.use(express.json({ limit: '20kb' }));
app.get('/health', (_req, res) => res.json({ status: 'OK', razorpayConfigured: Boolean(razorpay) }));
app.get('/ready', (_req, res) => {
  const ready = mongoose.connection.readyState === 1 && redis.isReady && sub.isReady;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/orders')({ redis, invalidate, processOrder }));

app.get('/api/catalog', requireAuth, (_req, res) => {
  res.json({ success: true, products: Object.entries(catalog).map(([product, price]) => ({ product, ...price })) });
});

async function recordPaymentFailure(order, payment) {
  if (payment.order_id !== order.razorpayOrderId || payment.status !== 'failed') {
    throw Error('Payment does not belong to this order or has not failed');
  }
  await Order.updateOne({ _id: order._id, paymentStatus: { $ne: 'PAID' } }, {
    $set: { paymentStatus: 'FAILED', status: 'PAYMENT_FAILED', paymentError: 'Payment failed. Please try again.' },
    $push: { timeline: { $each: [{ at: new Date(), type: 'PAYMENT_FAILED', actor: 'payment-service', message: 'Payment attempt failed' }], $slice: -200 } }
  });
  await invalidate();
}

app.post('/api/orders/:orderId/payment-failure', requireAuth, async (req, res) => {
  if (!razorpay) return res.status(503).json({ success: false, error: 'Payment provider is unavailable' });
  try {
    const order = await Order.findOne({ orderId: req.params.orderId, userId: req.user.sub });
    if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
    if (typeof req.body?.paymentId !== 'string') return res.status(400).json({ success: false, error: 'Payment ID is required' });
    const payment = await razorpay.payments.fetch(req.body.paymentId);
    await recordPaymentFailure(order, payment);
    return res.json({ success: true });
  } catch (error) {
    logger.warn('Payment failure verification: ' + error.message);
    return res.status(409).json({ success: false, error: 'Payment failure has not been confirmed yet. You can check again shortly.' });
  }
});

app.post('/api/orders/:orderId/retry', requireAuth, async (req, res) => {
  if (!razorpay) return res.status(503).json({ success: false, error: 'Payment provider is unavailable' });
  try {
    const order = await Order.findOne({ orderId: req.params.orderId, userId: req.user.sub });
    if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
    if (order.paymentStatus === 'PAID' || !order.razorpayOrderId) {
      return res.status(409).json({ success: false, error: 'This order cannot accept another payment' });
    }
    const gatewayOrder = await razorpay.orders.fetch(order.razorpayOrderId);
    if (gatewayOrder.status === 'paid' || gatewayOrder.amount_paid > 0) {
      return res.status(409).json({ success: false, error: 'Payment already received. Wait for confirmation before trying again.' });
    }
    // Reopen the existing payment order so retries keep their original price and reference.
    res.json({ success: true, orderId: order.orderId, razorpayOrderId: order.razorpayOrderId,
      amount: order.amountTotal, currency: order.currency.toUpperCase(), keyId: process.env.RAZORPAY_KEY_ID,
      items: order.items?.length ? order.items : [{ product: order.product, quantity: order.quantity }] });
  } catch (error) {
    logger.warn('Payment retry: ' + error.message);
    res.status(502).json({ success: false, error: 'Could not reopen payment. Please try again shortly.' });
  }
});

app.get('/api/notifications', requireAuth, async (req, res) => {
  const page = Number(req.query.page || 1);
  const status = req.query.status;
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 ||
      (status && !['QUEUED', 'RETRYING', 'SENT', 'FAILED'].includes(status))) {
    return res.status(400).json({ success: false, error: 'Invalid page or notification status' });
  }
  try {
    const query = { userId: req.user.sub, ...(status ? { status } : {}) };
    const collection = mongoose.connection.collection('notifications');
    const [notifications, total] = await Promise.all([
      collection.find(query).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 20).limit(20).toArray(),
      collection.countDocuments(query)
    ]);
    res.json({ success: true, notifications, page, total, pages: Math.ceil(total / 20) });
  } catch (error) {
    logger.error('Notification history read failed: ' + error.message);
    res.status(503).json({ success: false, error: 'Could not load notification history' });
  }
});

async function invalidate() {
  if (redis.isReady) await redis.incr('orders:list:version').catch(err => logger.warn(err.message));
}

app.post('/api/orders/checkout', requireAuth, async (req, res) => {
  if (!razorpay) {
    return res.status(503).json({ success: false, error: 'Razorpay test Key ID and Key Secret are not configured yet' });
  }
  let items;
  try { items = priceCart(req.body); }
  catch (error) { return res.status(400).json({ success: false, error: error.message }); }
  const orderId = 'ORD-' + randomUUID();
  const amountTotal = items.reduce((sum, item) => sum + item.unitAmount * item.quantity, 0);
  let order;
  try {
    order = await Order.create({
      orderId, userId: req.user.sub, items, product: items.map(item => item.product).join(', '),
      quantity: items.reduce((sum, item) => sum + item.quantity, 0), status: 'PAYMENT_PENDING', paymentStatus: 'UNPAID',
      amountTotal, currency: 'inr',
      timeline: [{ at: new Date(), type: 'CREATED', actor: 'customer', message: 'Order created; awaiting payment' }]
    });
    const gatewayOrder = await razorpay.orders.create({
      amount: amountTotal, currency: 'INR',
      receipt: orderId, notes: { localOrderId: orderId, userId: req.user.sub }
    });
    order.razorpayOrderId = gatewayOrder.id;
    await order.save();
    await invalidate();
    return res.status(201).json({ success: true, orderId, razorpayOrderId: gatewayOrder.id,
      amount: gatewayOrder.amount, currency: gatewayOrder.currency, keyId: process.env.RAZORPAY_KEY_ID, items: order.items });
  } catch (err) {
    if (order) await Order.deleteOne({ _id: order._id, paymentStatus: 'UNPAID' }).catch(() => {});
    logger.error('Razorpay order creation failed: ' + err.message);
    return res.status(502).json({ success: false, error: 'Could not start Razorpay checkout. Please try again.' });
  }
});

app.post('/api/payments/verify', requireAuth, async (req, res) => {
  if (!razorpay) return res.status(503).json({ success: false, error: 'Razorpay test keys are not configured yet' });
  const { orderId, razorpay_order_id: gatewayOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  if (![orderId, gatewayOrderId, paymentId, signature].every(value => typeof value === 'string')) {
    return res.status(400).json({ success: false, error: 'Payment confirmation fields are incomplete' });
  }
  try {
    const order = await Order.findOne({ orderId, userId: req.user.sub, razorpayOrderId: gatewayOrderId });
    if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
    // Crucially, use the gateway order ID stored by the server, not an untrusted ID alone.
    const expected = createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${order.razorpayOrderId}|${paymentId}`).digest('hex');
    if (!safeHexEqual(expected, signature)) return res.status(400).json({ success: false, error: 'Payment signature is invalid' });

    // Signature proves callback integrity; fetch the payment to check the actual captured state and amount.
    const payment = await razorpay.payments.fetch(paymentId);
    if (payment.order_id !== order.razorpayOrderId || payment.status !== 'captured') {
      return res.status(409).json({ success: false, error: 'Payment is not captured for this order yet' });
    }
    const paidOrder = await recordCapturedPayment({ orderId: order.orderId, gatewayOrderId: payment.order_id,
      paymentId: payment.id, amount: payment.amount, currency: payment.currency });
    return res.json({ success: true, order: paidOrder });
  } catch (err) {
    logger.error('Razorpay payment verification failed: ' + err.message);
    return res.status(502).json({ success: false, error: 'Payment could not be verified yet. Retry confirmation or check the webhook.' });
  }
});

io.use(async (socket, next) => {
  try {
    socket.user = await requireAuth.authenticate(socket.handshake.auth?.token);
    next();
  } catch { next(new Error('Authentication required')); }
});
io.on('connection', socket => {
  socket.join(`user:${socket.user.sub}`);
  const sessionCheck = setInterval(async () => {
    try { await requireAuth.authenticate(socket.handshake.auth?.token); }
    catch { socket.disconnect(true); }
  }, 30000);
  const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.user.exp * 1000 - Date.now()));
  socket.once('disconnect', () => { clearTimeout(expiry); clearInterval(sessionCheck); });
});

app.use((req, res) => res.status(404).json({ success: false, error: 'Endpoint not found', requestId: req.requestId }));
app.use((error, req, res, _next) => {
  const status = error.type === 'entity.parse.failed' ? 400 : error.status || 503;
  logger.error('Request failed', { requestId: req.requestId, error: error.message });
  res.status(status).json({ success: false, error: status === 400 ? 'Invalid JSON body' : 'Service unavailable. Try again shortly.', requestId: req.requestId });
});

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw Error('JWT_SECRET must be set to at least 32 characters');
  if (!process.env.INTERNAL_SERVICE_TOKEN || process.env.INTERNAL_SERVICE_TOKEN.length < 32) throw Error('INTERNAL_SERVICE_TOKEN must be set to at least 32 characters');
  await connectDB();
  await Order.init();
  await User.init();
  await redis.connect();
  await sub.connect();
  await sub.subscribe('order-updates', payload => {
    try {
      const { event, order } = JSON.parse(payload);
      if (['orderCreated', 'orderProcessed', 'orderFailed'].includes(event) && order?.userId) {
        io.to(`user:${order.userId}`).emit(event, order);
      }
    } catch (err) { logger.warn('Invalid Redis event: ' + err.message); }
  });
  server.listen(port, () => logger.info('API Gateway listening on ' + port));
}
let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true; io.close();
  if (sub.isOpen) await sub.disconnect();
  if (redis.isOpen) await redis.disconnect();
  await mongoose.disconnect(); process.exit(0);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
start().catch(err => { logger.error(err.message); process.exit(1); });
