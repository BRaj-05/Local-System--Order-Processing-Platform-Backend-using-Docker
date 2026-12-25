// Pipe into the order-service container. This worker listens on its own port.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Order = require('./src/models/Order');
const mongoose = require('mongoose');
const id = 'check-' + randomUUID();
Object.assign(process.env, { PORT: '4932', FAIL_PRODUCT: 'Printer' });
require('./src/index');
async function check() {
  await mongoose.connection.asPromise();
  await Order.create({ orderId: id, userId: id, product: 'Printer', quantity: 1,
    status: 'PENDING', paymentStatus: 'PAID', razorpayPaymentId: id, amountTotal: 13500, currency: 'inr' });
  const url = 'http://localhost:4932/internal/orders/' + id + '/process';
  for (let i = 0; i < 50; i++) {
    try { await fetch('http://localhost:4932/health'); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  const send = () => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json',
    'x-service-token': process.env.INTERNAL_SERVICE_TOKEN }, body: JSON.stringify({ paymentId: id }) }).then(r => r.json());
  const first = (await send()).order;
  assert.equal(first.status, 'FAILED');
  assert.equal(first.paymentStatus, 'PAID');
  assert.equal((await send()).order.failedAt, first.failedAt);
  console.log('PASS: failed fulfillment preserves captured payment and the original failure timestamp.');
}
check().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(async () => {
  await Order.deleteOne({ orderId: id }); process.exit(process.exitCode || 0);
});
