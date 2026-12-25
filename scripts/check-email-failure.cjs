const mongoose = require('mongoose');
const amqp = require('amqplib');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Notification = require('./src/models/Notification');
const jobId = 'email-failure-' + randomUUID();
async function check() {
  await mongoose.connect(process.env.MONGODB_URI);
  const rabbit = await amqp.connect(process.env.RABBITMQ_URL);
  try {
    await Notification.create({ jobId, orderId: jobId, userId: jobId, recipient: 'invalid-recipient' });
    const channel = await rabbit.createConfirmChannel();
    channel.sendToQueue('order.notifications', Buffer.from(JSON.stringify({
      jobId, attempt: 1, order: { orderId: jobId, product: 'Test', quantity: 1, status: 'PROCESSED' }
    })), { persistent: true });
    await channel.waitForConfirms();
    for (let i = 0; i < 200; i++) {
      const row = await Notification.findOne({ jobId });
      if (row.status === 'FAILED') {
        assert.equal(row.attempts, 3);
        assert.equal(row.history.filter(entry => entry.status === 'RETRYING').length, 2);
        assert(row.history.some(entry => entry.status === 'FAILED'));
        console.log('PASS: three failed email attempts, two retries and persistent FAILED history.');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Email retries timed out');
  } finally {
    await Notification.deleteOne({ jobId });
    await rabbit.close();
    await mongoose.disconnect();
  }
}
check().catch(error => { console.error(error.message); process.exitCode = 1; });
