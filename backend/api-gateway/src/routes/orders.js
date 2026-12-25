const express = require('express');
const Order = require('../models/Order');
const requireAuth = require('../middleware/requireAuth');
const { scope, allowRoles } = require('../middleware/permissions');
const STATUSES = ['PAYMENT_PENDING', 'PAYMENT_FAILED', 'PENDING', 'PROCESSED', 'FAILED'];

module.exports = function ordersRouter({ redis, invalidate, processOrder }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/overview', async (req, res, next) => {
    try {
      const rows = await Order.aggregate([
        { $match: scope(req.user) },
        { $group: { _id: null, total: { $sum: 1 },
          capturedAmount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'PAID'] }, '$amountTotal', 0] } },
          processed: { $sum: { $cond: [{ $eq: ['$status', 'PROCESSED'] }, 1, 0] } },
          paymentFailed: { $sum: { $cond: [{ $eq: ['$status', 'PAYMENT_FAILED'] }, 1, 0] } },
          needsAttention: { $sum: { $cond: [{ $and: [{ $eq: ['$paymentStatus', 'PAID'] }, { $in: ['$status', ['PENDING', 'FAILED']] }] }, 1, 0] } }
        } }
      ]);
      res.json({ success: true, overview: rows[0] || { total: 0, capturedAmount: 0, processed: 0, paymentFailed: 0, needsAttention: 0 } });
    } catch (error) { next(error); }
  });

  router.get('/orders', async (req, res, next) => {
    const status = String(req.query.status || 'ALL').toUpperCase();
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 100);
    const search = req.query.q || '';
    if ((status !== 'ALL' && !STATUSES.includes(status)) ||
        !Number.isSafeInteger(page) || page < 1 || page > 10000 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        typeof search !== 'string' || search.length > 100) {
      return res.status(400).json({ success: false, error: 'Invalid status, search, page or limit' });
    }
    try {
      const query = { ...scope(req.user), ...(status === 'ALL' ? {} : { status }) };
      if (search.trim()) {
        const pattern = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [{ orderId: new RegExp(pattern, 'i') }, { product: new RegExp(pattern, 'i') }];
      }
      const version = redis.isReady ? await redis.get('orders:list:version').catch(() => null) : null;
      const key = version === null ? null : 'orders:list:' + (version || '0') + ':' +
        JSON.stringify([req.user.sub, req.user.role, status, search, page, limit]);
      const cached = key ? await redis.get(key).catch(() => null) : null;
      if (cached) return res.set('X-Cache', 'HIT').json(JSON.parse(cached));
      const [orders, total] = await Promise.all([
        Order.find(query).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Order.countDocuments(query)
      ]);
      const data = { success: true, orders, total, page, pages: Math.ceil(total / limit) };
      if (key) await redis.setEx(key, 15, JSON.stringify(data)).catch(() => {});
      res.set('X-Cache', 'MISS').json(data);
    } catch (error) { next(error); }
  });

  router.get('/orders/:orderId', async (req, res, next) => {
    try {
      const order = await Order.findOne({ orderId: req.params.orderId, ...scope(req.user) }).lean();
      if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
      // Preserve history display for documents created before timeline was introduced.
      if (!order.timeline?.length) {
        order.timeline = [{ at: order.createdAt, type: 'CREATED', actor: 'system', message: 'Order created' }];
        if (order.processedAt || order.failedAt) order.timeline.push({
          at: order.processedAt || order.failedAt, type: order.status, actor: 'system', message: 'Recorded order outcome'
        });
      }
      res.json({ success: true, order });
    } catch (error) { next(error); }
  });

  router.post('/orders/:orderId/notes', allowRoles('SUPPORT', 'ADMIN'), async (req, res, next) => {
    const message = req.body?.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 500) {
      return res.status(400).json({ success: false, error: 'Write a customer-visible note of 1 to 500 characters' });
    }
    try {
      const order = await Order.findOneAndUpdate({ orderId: req.params.orderId }, {
        $push: { timeline: { $each: [{ at: new Date(), type: 'STAFF_NOTE', actor: req.user.role, message: message.trim() }], $slice: -200 } }
      }, { new: true });
      if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
      await invalidate();
      res.json({ success: true, order });
    } catch (error) { next(error); }
  });

  router.post('/orders/:orderId/resume', allowRoles('SUPPORT', 'ADMIN'), async (req, res, next) => {
    try {
      const order = await Order.findOne({ orderId: req.params.orderId });
      if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
      if (order.paymentStatus !== 'PAID' || order.status !== 'PENDING') {
        return res.status(409).json({ success: false, error: 'Recovery applies to paid orders awaiting processing' });
      }
      const result = await processOrder(order.orderId, order.razorpayPaymentId);
      await invalidate();
      res.json({ success: true, order: result });
    } catch (error) { next(error); }
  });
  return router;
};
