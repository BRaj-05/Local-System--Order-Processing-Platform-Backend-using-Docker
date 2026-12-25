const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const api = process.env.API_URL || 'http://localhost:4000';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(path, options) {
  const response = await fetch(api + path, options);
  const data = await response.json();
  return { response, data };
}

(async () => {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(api + '/health')).ok) break; } catch {}
    if (i === 59) throw Error('Gateway unavailable');
    await sleep(1000);
  }
  const email = `smoke-${randomUUID()}@example.test`;
  const credentials = { email, password: 'Demo-password-42!' };
  const { response: registration, data: account } = await request('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials)
  });
  assert.equal(registration.status, 201, JSON.stringify(account));
  const auth = { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' };
  const checkout = await request('/api/orders/checkout', {
    method: 'POST', headers: auth, body: JSON.stringify({ product: 'Laptop', quantity: 1 })
  });
  assert.equal(checkout.response.status, 201, JSON.stringify(checkout.data));
  assert.match(checkout.data.razorpayOrderId, /^order_/);
  assert.match(checkout.data.keyId, /^rzp_test_/);
  const list = await request('/api/orders?status=PAYMENT_PENDING', { headers: auth });
  assert.equal(list.response.status, 200);
  assert(list.data.orders.some(order => order.orderId === checkout.data.orderId));
  const cached = await fetch(api + '/api/orders?status=PAYMENT_PENDING', { headers: auth });
  assert.equal(cached.headers.get('X-Cache'), 'HIT');
  const anonymous = await fetch(api + '/api/orders');
  assert.equal(anonymous.status, 401);
  console.log('Registration, authenticated checkout, owner-scoped orders, and Redis cache passed.');
  console.log('Complete Razorpay test checkout in the browser to exercise signature verification and direct HTTP processing.');
})().catch(err => { console.error(err); process.exit(1); });
