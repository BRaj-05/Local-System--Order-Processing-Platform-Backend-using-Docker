const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const express = require('express');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const { createClient } = require('redis');
const amqp = require('amqplib');
const Notification = require('./models/Notification');

const app = express();
const redis = createClient({ url: process.env.REDIS_URL || 'redis://127.0.0.1:6379' });
const subscriber = redis.duplicate();
redis.on('error', error => console.error('Redis:', error.message));
subscriber.on('error', error => console.error('Redis subscriber:', error.message));
const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST || '127.0.0.1',
  port: Number(process.env.SMTP_PORT || 1025),
  secure: process.env.SMTP_SECURE === 'true',
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000
});
const JOBS = 'order.notifications';
const DEAD = JOBS + '.dlq';
let stopping = false;
let scanning = false;

async function publish(channel, queue, job) {
  await new Promise((resolve, reject) => channel.sendToQueue(queue, Buffer.from(JSON.stringify(job)), {
    persistent: true, contentType: 'application/json', messageId: job.jobId
  }, error => error ? reject(error) : resolve()));
}

async function start() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/order-management');
  await Notification.init();
  await redis.connect();
  await subscriber.connect();
  const rabbit = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://app:app@127.0.0.1:5672');
  rabbit.on('error', error => console.error('RabbitMQ:', error.message));
  rabbit.on('close', () => { if (!stopping) process.exit(1); });
  const channel = await rabbit.createConfirmChannel();
  channel.on('error', error => console.error('Queue:', error.message));
  channel.on('close', () => { if (!stopping) process.exit(1); });
  await channel.assertQueue(JOBS, { durable: true });
  await channel.assertQueue(DEAD, { durable: true });
  for (let attempt = 1; attempt < 3; attempt++) {
    await channel.assertQueue(JOBS + '.retry.' + attempt, {
      durable: true, messageTtl: 500 * 2 ** (attempt - 1),
      deadLetterExchange: '', deadLetterRoutingKey: JOBS
    });
  }
  await channel.prefetch(1);

  async function enqueue(order) {
    if (!order?.orderId || !['PROCESSED', 'FAILED'].includes(order.status)) return;
    const jobId = order.orderId + ':' + order.status;
    const recipient = await mongoose.connection.collection('users').findOne({
      _id: mongoose.isValidObjectId(order.userId) ? new mongoose.Types.ObjectId(order.userId) : null
    }, { projection: { email: 1 } });
    // Historical demo records without an account cannot receive email.
    if (!recipient) return;
    try {
      await Notification.create({
        jobId, orderId: order.orderId, userId: order.userId, recipient: recipient.email,
        history: [{ at: new Date(), status: 'QUEUED', message: 'Order status email queued' }]
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const previous = await Notification.findOne({ jobId });
      if (!previous || ['SENT', 'FAILED'].includes(previous.status) || Date.now() - previous.updatedAt.getTime() < 60000) return;
    }
    await publish(channel, JOBS, { jobId, order, attempt: 1 });
  }

  await channel.consume(JOBS, async message => {
    if (!message) return;
    let job;
    let record;
    try {
      job = JSON.parse(message.content.toString());
      if (!job?.jobId || !job.order || !Number.isInteger(job.attempt)) throw Error('Invalid job');
      record = await Notification.findOne({ jobId: job.jobId });
      if (!record) throw Error('Notification record missing');
      if (['SENT', 'FAILED'].includes(record.status)) { channel.ack(message); return; }
      record.attempts += 1;
      record.history.push({ at: new Date(), status: 'SENDING', message: 'Sending order email, attempt ' + record.attempts });
      await record.save();
      if (Number(process.env.NOTIFY_FAILURE_RATE || 0) > Math.random()) throw Error('Simulated delivery failure');
      const result = await transport.sendMail({
        from: process.env.SMTP_FROM || 'Order Demo <orders@example.test>',
        to: record.recipient,
        messageId: '<' + record._id + '@order-demo.local>',
        subject: 'Order ' + record.orderId + ' - ' + job.order.status,
        text: [
          'Your order ' + record.orderId + ' is ' + job.order.status.toLowerCase() + '.',
          ...(job.order.items?.length ? job.order.items.map(item => item.product + ' x ' + item.quantity) : ['Product: ' + job.order.product]),
          'Quantity: ' + job.order.quantity,
          'Payment status: ' + job.order.paymentStatus,
          job.order.status === 'FAILED' ? 'Payment remains recorded. Contact support about the failed order.' : 'Thank you for your order.'
        ].join('\n')
      });
      if (!result.accepted?.length) throw Error('Mail server did not accept the recipient');
      record.status = 'SENT';
      record.messageId = result.messageId;
      record.sentAt = new Date();
      record.history.push({ at: new Date(), status: 'SENT', message: 'Email accepted by the mail server' });
      await record.save();
      await redis.setEx('notification:done:' + job.jobId, 604800, '1')
        .catch(error => console.error('Notification marker:', error.message));
      channel.ack(message);
    } catch (error) {
      try {
        const exhausted = !record || record.attempts >= 3;
        if (record) {
          record.status = exhausted ? 'FAILED' : 'RETRYING';
          // Store a readable category without SMTP credentials or raw provider responses.
          record.history.push({ at: new Date(), status: record.status,
            message: exhausted ? 'Delivery failed after all attempts' : 'Mail delivery failed; retry scheduled' });
          await record.save();
        }
        const next = { ...job, attempt: (job?.attempt || 3) + 1 };
        await publish(channel, exhausted ? DEAD : JOBS + '.retry.' + Math.min(record.attempts, 2), next);
        channel.ack(message);
      } catch (retryError) {
        console.error('Notification retry failed:', retryError.message);
        channel.nack(message, false, true);
      }
    }
  });

  await subscriber.subscribe('order-updates', payload => {
    Promise.resolve().then(() => JSON.parse(payload)).then(({ order }) => enqueue(order))
      .catch(error => console.error('Notification enqueue:', error.message));
  });

  // Recover broadcasts missed while this subscriber was offline. The unique jobId
  // prevents duplicate records. Large deployments can replace this scan with an outbox.
  async function reconcile() {
    if (scanning || stopping) return;
    scanning = true;
    try {
      const cursor = mongoose.connection.collection('orders').find({
        status: { $in: ['PROCESSED', 'FAILED'] }, paymentStatus: 'PAID'
      });
      for await (const order of cursor) await enqueue(order);
    } catch (error) { console.error('Notification recovery:', error.message); }
    finally { scanning = false; }
  }
  const timer = setInterval(reconcile, 10000);
  await reconcile();
  app.get('/health', (_req, res) => res.json({ status: 'healthy' }));
  app.get('/ready', (_req, res) => res.json({ status: 'ready' }));
  const server = app.listen(Number(process.env.PORT || 4102), () => console.log('Email notification service ready'));
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    server.close();
    transport.close();
    await subscriber.disconnect();
    await redis.disconnect();
    await rabbit.close();
    await mongoose.disconnect();
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
start().catch(error => { console.error(error.message); process.exit(1); });
