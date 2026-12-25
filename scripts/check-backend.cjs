// Run inside the API container. Razorpay network calls use controlled fixtures.
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const mongoose = require('mongoose');
const { createClient } = require('redis');
const Order = require('./src/models/Order');
const User = require('./src/models/User');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixtures = new Map();
const users = [];
const accounts = [];
const cache = createClient({ url: process.env.REDIS_URL });
const key = randomBytes(32).toString('hex');
Object.assign(process.env, { PORT: '4931', RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: key, RAZORPAY_WEBHOOK_SECRET: randomUUID() });
class TestRazorpay {
  orders = { create: async input => {
    const id = 'order_' + randomUUID();
    fixtures.set(id, input);
    return { ...input, id };
  }, fetch: async id => ({ ...fixtures.get(id), id, status: 'attempted', amount_paid: 0 }) };
  payments = { fetch: async id => {
    const failed = id.startsWith('fail_');
    const orderId = id.slice(failed ? 5 : 4);
    return { id, order_id: orderId, status: failed ? 'failed' : 'captured', ...fixtures.get(orderId) };
  }};
}
const provider = require.resolve('razorpay');
require(provider);
require.cache[provider].exports = TestRazorpay;
require('./src/index');
const base = 'http://127.0.0.1:4931';
async function api(path, token, body, expected = 200, headers = {}) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }), ...headers },
    body: body && JSON.stringify(body)
  });
  assert.equal(res.status, expected, path);
  return { data: await res.json(), headers: res.headers };
}
async function account() {
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
  const { data } = await api('/api/auth/register', null, { ...credentials, role: 'ADMIN' }, 201);
  users.push(data.user.id);
  accounts.push(credentials);
  assert.equal(data.user.role, 'CUSTOMER', 'Public registration cannot grant admin access');
  await api('/api/auth/login', null, { ...credentials, password: 'wrong' }, 401);
  return (await api('/api/auth/login', null, credentials)).data.token;
}
// Socket.IO over Engine.IO websocket transport. Observe the same private room as the React client.
function watchOrder(token, orderId) {
  const socket = new WebSocket('ws://127.0.0.1:4931/socket.io/?EIO=4&transport=websocket');
  let connected;
  const ready = new Promise(resolve => { connected = resolve; });
  const terminalEvent = new Promise(resolve => {
    socket.onmessage = ({ data }) => {
      if (data.startsWith('0')) socket.send('40' + JSON.stringify({ token }));
      if (data.startsWith('40')) connected();
      if (data === '2') socket.send('3');
      if (data.startsWith('42')) {
        const [name, order] = JSON.parse(data.slice(2));
        if (name === 'orderProcessed' && order.orderId === orderId) resolve(order.status);
      }
    };
  });
  const bounded = promise => Promise.race([promise, delay(10000).then(() => { throw Error('Socket timed out'); })]);
  return { ready: bounded(ready), terminalEvent, wait: () => bounded(terminalEvent), close: () => socket.close() };
}

async function check() {
  await cache.connect();
  for (let i = 0; i < 50; i++) {
    try { await api('/health'); break; } catch { await delay(200); }
  }
  await api('/api/orders', null, undefined, 401);
  const alice = await account(), bob = await account();
  await api('/api/auth/me', alice);
  await api('/api/orders/checkout', alice, { product: 'Laptop', quantity: 0 }, 400);
  const { data: checkout } = await api('/api/orders/checkout', alice, { items: [{ product: 'Laptop', quantity: 1 }, { product: 'Mouse', quantity: 2 }], amount: 1 }, 201);
  assert.equal(checkout.amount, 89300);
  assert.equal(checkout.items.length, 2);
  await api('/api/orders/checkout', alice, { items: [] }, 400);
  await api('/api/orders/checkout', alice, { items: [{ product: 'Mouse', quantity: 8 }, { product: 'Mouse', quantity: 8 }] }, 400);
  await api('/api/orders/' + checkout.orderId + '/payment-failure', bob, { paymentId: 'fail_' + checkout.razorpayOrderId }, 404);
  await api('/api/orders/' + checkout.orderId + '/payment-failure', alice, { paymentId: 'fail_' + checkout.razorpayOrderId });
  const failedOrder = (await api('/api/orders?status=PAYMENT_FAILED', alice)).data.orders[0];
  assert.equal(failedOrder.paymentStatus, 'FAILED');
  const retry = await api('/api/orders/' + checkout.orderId + '/retry', alice, {});
  assert.equal(retry.data.razorpayOrderId, checkout.razorpayOrderId);
  assert.equal(retry.data.amount, 89300);
  assert.equal(fixtures.size, 1);
  console.log('PASS multi-product server-priced total, verified payment failure, owner isolation and retry of original payment order.');
  const internalUrl = process.env.ORDER_SERVICE_URL + '/internal/orders/' + checkout.orderId + '/process';
  const processRequest = { method: 'POST', body: JSON.stringify({ paymentId: 'pending' }), headers: { 'Content-Type': 'application/json' } };
  assert.equal((await fetch(internalUrl, processRequest)).status, 401);
  processRequest.headers['x-service-token'] = process.env.INTERNAL_SERVICE_TOKEN;
  assert.equal((await fetch(internalUrl, processRequest)).status, 409);
  assert((await api('/api/orders', alice)).data.orders.some(o => o.orderId === checkout.orderId));
  assert.equal((await api('/api/orders', alice)).headers.get('x-cache'), 'HIT');
  assert.equal((await api('/api/orders', bob)).data.orders.length, 0);
  const payment = 'pay_' + checkout.razorpayOrderId;
  const signature = createHmac('sha256', key).update(checkout.razorpayOrderId + '|' + payment).digest('hex');
  const callback = { orderId: checkout.orderId, razorpay_payment_id: payment, razorpay_order_id: checkout.razorpayOrderId, razorpay_signature: signature };
  await api('/api/payments/verify', bob, callback, 404);
  const event = { event: 'payment.captured', payload: { payment: { entity: { id: payment, order_id: checkout.razorpayOrderId, amount: checkout.amount, currency: 'INR', status: 'captured' } } } };
  const hook = createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(JSON.stringify(event)).digest('hex');
  const socket = watchOrder(alice, checkout.orderId);
  await socket.ready;
  await Promise.all([api('/api/payments/verify', alice, callback), api('/api/payments/webhook', null, event, 200, { 'x-razorpay-signature': hook })]);
  assert.equal(await socket.wait(), 'PROCESSED');
  socket.close();
  const before = (await api('/api/orders', alice)).data.orders[0];
  assert.equal(before.status, 'PROCESSED');
  assert.equal(before.paymentStatus, 'PAID');
  await api('/api/orders/' + checkout.orderId + '/retry', alice, {}, 409);
  await api('/api/orders/' + checkout.orderId + '/payment-failure', alice, { paymentId: 'fail_' + checkout.razorpayOrderId });
  assert.equal((await api('/api/orders', alice)).data.orders[0].paymentStatus, 'PAID');
  const replay = await api('/api/payments/verify', alice, callback);
  assert.equal(replay.data.order.processedAt, before.processedAt);
  const marker = 'notification:done:' + checkout.orderId + ':PROCESSED';
  for (let i = 0; i < 50 && !await cache.exists(marker); i++) await delay(100);
  assert.equal(await cache.exists(marker), 1);
  const history = (await api('/api/notifications', alice)).data.notifications;
  const email = history.find(item => item.orderId === checkout.orderId);
  assert.equal(email.status, 'SENT');
  assert.equal(email.attempts, 1);
  assert(email.history.some(entry => entry.status === 'SENT'));
  assert.equal((await api('/api/notifications', bob)).data.total, 0);
  await api('/api/notifications', null, undefined, 401);
  await api('/api/notifications?status=INVALID', alice, undefined, 400);
  console.log('PASS: email accepted by SMTP, stored delivery history, duplicate suppression and private notification API.');

  await api('/api/admin/users', alice, undefined, 403);
  await api('/api/orders/' + checkout.orderId, bob, undefined, 404);
  await api('/api/orders/' + checkout.orderId + '/notes', alice, { message: 'Unauthorized note' }, 403);
  await api('/api/orders/' + checkout.orderId + '/resume', alice, {}, 403);
  const overview = (await api('/api/overview', alice)).data.overview;
  assert.equal(overview.total, 1);
  assert.equal(overview.capturedAmount, 89300);
  assert.equal((await api('/api/orders?q=Laptop&limit=1&page=1', alice)).data.total, 1);
  assert.equal((await api('/api/orders?q=.&limit=1', alice)).data.total, 0);
  assert.equal((await api('/api/orders?page=2&limit=1', alice)).data.orders.length, 0);
  await api('/api/orders?limit=0', alice, undefined, 400);
  const detail = (await api('/api/orders/' + checkout.orderId, alice)).data.order;
  assert.equal(detail.timeline.filter(item => item.type === 'PAYMENT_CAPTURED').length, 1);
  assert.equal(detail.timeline.filter(item => item.type === 'FULFILLED').length, 1);
  const admin = await account();
  await User.updateOne({ _id: users[2] }, { $set: { role: 'ADMIN' } });
  assert((await api('/api/admin/users', admin)).data.users.length >= 3);
  const roleChange = await fetch(base + '/api/admin/users/' + users[1] + '/role', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin },
    body: JSON.stringify({ role: 'SUPPORT', currentRole: 'CUSTOMER' })
  });
  assert.equal(roleChange.status, 200);
  await api('/api/orders', bob, undefined, 401);
  const support = (await api('/api/auth/login', null, accounts[1])).data.token;
  assert((await api('/api/orders', support)).data.orders.some(item => item.orderId === checkout.orderId));
  await api('/api/admin/users', support, undefined, 403);
  await api('/api/orders/' + checkout.orderId + '/notes', support, { message: 'Your order has been reviewed.' });
  const note = (await api('/api/orders/' + checkout.orderId, alice)).data.order.timeline.at(-1);
  assert.equal(note.type, 'STAFF_NOTE');
  assert.equal(note.message, 'Your order has been reviewed.');
  const protectedAdmin = await fetch(base + '/api/admin/users/' + users[2] + '/role', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin },
    body: JSON.stringify({ role: 'CUSTOMER', currentRole: 'ADMIN' })
  });
  assert.equal(protectedAdmin.status, 409);
  const recoveryId = 'recovery-' + randomUUID();
  await Order.create({ orderId: recoveryId, userId: users[0], product: 'Mouse', quantity: 1, amountTotal: 3200,
    currency: 'inr', status: 'PENDING', paymentStatus: 'PAID', razorpayPaymentId: 'pay_recovery' });
  const recovered = await api('/api/orders/' + recoveryId + '/resume', support, {});
  assert.equal(recovered.data.order.status, 'PROCESSED');
  await api('/api/orders/' + checkout.orderId + '/resume', support, {}, 409);
  await api('/api/auth/logout', alice, {});
  await api('/api/orders', alice, undefined, 401);
  console.log('PASS RBAC, rejected role escalation, immediate revocation, overview, literal search, pagination, atomic timeline, support notes and paid-order recovery.');
  await cache.del(marker);
  for (let i = 0; i < 30; i++) {
    const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (res.status === 429) break;
    assert.equal(res.status, 401);
    assert(i < 29, 'Auth limit must eventually reject attempts');
  }
  console.log('PASS: registration, login, auth throttling, live socket update, protected API, owner isolation, cache hit, checkout, concurrent webhook and callback, stable fulfillment timestamp and RabbitMQ worker completion.');
}
check().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(async () => {
  try {
    await Order.deleteMany({ userId: { $in: users } });
    await User.deleteMany({ _id: { $in: users } });
    await mongoose.connection.collection('notifications').deleteMany({ userId: { $in: users } });
    if (cache.isOpen) await cache.quit();
  } finally { process.exit(process.exitCode || 0); }
});
