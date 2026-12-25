import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockOrderForm from './MockOrderForm';

test('checks out a multi-product cart and reopens the same order after failure', async () => {
  const items = [{ product: 'Laptop', quantity: 1 }, { product: 'Mouse', quantity: 1 }];
  const checkout = { orderId: 'ORD-test', razorpayOrderId: 'order-test', amount: 86100, currency: 'INR', keyId: 'rzp_test', items };
  const requests = [];
  global.fetch = jest.fn(async (url, options) => {
    requests.push({ url, body: options?.body && JSON.parse(options.body) });
    const data = url.endsWith('/api/catalog') ? { products: [
      { product: 'Laptop', unitAmount: 82900 }, { product: 'Mouse', unitAmount: 3200 }
    ] } : url.endsWith('/payment-failure') ? { success: true } : checkout;
    return { ok: true, json: async () => data };
  });
  const events = {};
  let instance;
  window.Razorpay = jest.fn(function(options) {
    instance = this;
    this.options = options;
    this.on = (name, handler) => { events[name] = handler; };
    this.open = jest.fn();
    this.close = jest.fn();
  });
  render(<MockOrderForm token="test" user={{ email: 'test@example.test' }} onOrderCreated={jest.fn()} />);
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Add to order' }).length).toBe(2));
  fireEvent.click(screen.getAllByRole('button', { name: 'Add to order' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Add to order' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue to payment' }));
  await waitFor(() => expect(instance.open).toHaveBeenCalled());
  expect(requests.find(request => request.url.endsWith('/api/orders/checkout')).body.items).toEqual(items);
  await act(async () => events['payment.failed']({ error: { metadata: { payment_id: 'pay_failed' } } }));
  expect(screen.getByText('Payment failed. Would you like to try again?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry payment' }));
  await waitFor(() => expect(window.Razorpay).toHaveBeenCalledTimes(2));
  expect(instance.options.order_id).toBe('order-test');
  expect(requests.some(request => request.url.endsWith('/ORD-test/retry'))).toBe(true);
  delete window.Razorpay;
  delete global.fetch;
});
