/*
 * Safe local integration check. It uses the already-running local services,
 * creates one uniquely named account/order, and removes only those records.
 * No payment provider or external SMTP is called; notification delivery, if
 * enabled, is confined to the local Mailpit stub.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require(path.join(__dirname, '..', 'backend', 'api-gateway', 'node_modules', 'mongoose'));
const User = require(path.join(__dirname, '..', 'backend', 'api-gateway', 'src', 'models', 'User'));
const Order = require(path.join(__dirname, '..', 'backend', 'api-gateway', 'src', 'models', 'Order'));
const ioClient = require(path.join(__dirname, '..', 'frontend', 'node_modules', 'socket.io-client')).io;
require(path.join(__dirname, '..', 'backend', 'api-gateway', 'node_modules', 'dotenv')).config({ path: path.join(__dirname, '..', '.env') });

const api = process.env.INTEGRATION_API_URL || 'http://127.0.0.1:4000';
const orderService = process.env.INTEGRATION_ORDER_SERVICE_URL || 'http://127.0.0.1:4101';
const marker = 'integration-' + randomUUID();
const email = `${marker}@example.test`;
const password = 'Integration-password-42!';
let userId;
let token;
let orderId;

async function request(route, options = {}) {
  const response = await fetch(api + route, {
    ...options,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
    body: options.body && JSON.stringify(options.body)
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

function waitForSocket(socket, event, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Socket timed out waiting for ${event}`)), timeout);
    socket.once(event, value => { clearTimeout(timer); resolve(value); });
  });
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/order-management');

  let result = await request('/api/auth/register', { method: 'POST', body: { email, password, role: 'ADMIN' } });
  assert.equal(result.response.status, 201, 'synthetic registration');
  assert.equal(result.data.user.role, 'CUSTOMER', 'public registration cannot self-escalate');
  userId = result.data.user.id;
  token = result.data.token;

  result = await request('/api/auth/login', { method: 'POST', body: { email, password: 'wrong-password' } });
  assert.equal(result.response.status, 401, 'wrong password rejected');
  result = await request('/api/catalog');
  assert.equal(result.response.status, 200, 'authenticated catalog');
  result = await request('/api/orders');
  assert.equal(result.response.status, 200, 'authenticated empty order list');

  orderId = 'INT-' + randomUUID();
  await Order.create({
    orderId, userId, product: 'Laptop', quantity: 1, amountTotal: 65000, currency: 'inr',
    status: 'PENDING', paymentStatus: 'PAID', razorpayPaymentId: 'synthetic-payment-' + marker,
    items: [{ product: 'Laptop', quantity: 1, unitAmount: 65000 }],
    timeline: [{ type: 'CREATED', actor: 'integration-test', message: 'Synthetic test order' }]
  });

  const socket = ioClient(api, { auth: { token }, transports: ['websocket'], reconnection: false });
  await waitForSocket(socket, 'connect');
  const sendProcess = () => fetch(`${orderService}/internal/orders/${orderId}/process`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-service-token': process.env.INTERNAL_SERVICE_TOKEN },
    body: JSON.stringify({ paymentId: 'synthetic-payment-' + marker })
  });
  const firstEvent = waitForSocket(socket, 'orderProcessed');
  const [first, second] = await Promise.all([sendProcess(), sendProcess()]);
  assert.equal(first.status, 200, 'first concurrent process request');
  assert.equal(second.status, 200, 'second concurrent process request is idempotent');
  const processed = await Order.findOne({ orderId }).lean();
  assert.equal(processed.status, 'PROCESSED');
  assert.equal(processed.paymentStatus, 'PAID');
  assert.equal(processed.timeline.filter(entry => entry.type === 'FULFILLED').length, 1, 'one state transition persisted');
  await firstEvent;
  socket.close();

  const reconnected = ioClient(api, { auth: { token }, transports: ['websocket'], reconnection: false });
  await waitForSocket(reconnected, 'connect');
  const replayEvent = waitForSocket(reconnected, 'orderProcessed');
  const replay = await sendProcess();
  assert.equal(replay.status, 200, 'terminal replay remains safe after reconnect');
  await replayEvent;
  reconnected.close();

  result = await request('/api/orders?limit=1');
  assert.equal(result.response.status, 200);
  assert(result.data.orders.some(order => order.orderId === orderId), 'owner can read synthetic order');
  result = await request('/api/auth/logout', { method: 'POST' });
  assert.equal(result.response.status, 200, 'logout');
  result = await request('/api/orders');
  assert.equal(result.response.status, 401, 'revoked token rejected');
  console.log('PASS auth validation, authorization boundary, persistence, concurrent idempotent fulfillment, live update, reconnect replay, and token revocation');
}

main().catch(error => {
  console.error('FAIL', error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (orderId) await Order.deleteOne({ orderId }).catch(() => {});
  if (userId) await User.deleteOne({ _id: userId }).catch(() => {});
  if (mongoose.connection.readyState) await mongoose.disconnect();
});
