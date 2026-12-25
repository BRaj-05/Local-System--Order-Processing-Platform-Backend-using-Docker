import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Divider, Grid, Paper, Stack, TextField, Typography } from '@mui/material';

const API_URL = process.env.REACT_APP_API_URL || '';
const money = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount / 100);
const descriptions = {
  Laptop: 'Work, create and connect', Smartphone: 'Your everyday companion',
  Headphones: 'Focus on every detail', Monitor: 'Room for bigger ideas',
  Keyboard: 'Make every keystroke count', Mouse: 'Precision at your fingertips',
  Tablet: 'Ideas on the move', Printer: 'Bring your work to life'
};

export default function MockOrderForm({ token, user, onOrderCreated, retryOrder }) {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [failedOrder, setFailedOrder] = useState(null);
  const [pendingPayment, setPendingPayment] = useState(null);

  async function request(path, body) {
    const response = await fetch(API_URL + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request could not be completed');
    return data;
  }

  useEffect(() => {
    let active = true;
    request('/api/catalog').then(data => { if (active) setProducts(data.products); })
      .catch(error => { if (active) setNotice({ severity: 'error', message: error.message }); });
    return () => { active = false; };
    // The catalog is fetched again when the account changes.
  }, [token]);

  useEffect(() => {
    if (retryOrder) retry(retryOrder);
    // A retry request comes from the order table.
  }, [retryOrder]);

  async function confirm(orderId, result) {
    const data = await request('/api/payments/verify', { orderId, ...result });
    setPendingPayment(null);
    setFailedOrder(null);
    setCart({});
    setNotice({ severity: data.order.status === 'FAILED' ? 'warning' : 'success',
      message: data.order.status === 'FAILED' ? 'Payment received, but order processing failed. See your order history.' : 'Payment received. Your order is complete.' });
    onOrderCreated();
  }

  function openCheckout(data) {
    if (!window.Razorpay) throw new Error('Payment checkout could not load. Check your connection and try again.');
    let paymentFailed = false;
    let verifying = false;
    const checkout = new window.Razorpay({
      key: data.keyId, order_id: data.razorpayOrderId, amount: data.amount, currency: data.currency,
      name: 'Orderdesk', description: data.items.map(item => item.product + ' × ' + item.quantity).join(', '),
      prefill: { email: user?.email || '' }, theme: { color: '#136c60' },
      retry: { enabled: false },
      handler: async result => {
        verifying = true;
        try { await confirm(data.orderId, result); }
        catch (error) {
          setPendingPayment({ orderId: data.orderId, result });
          setNotice({ severity: 'warning', message: 'Payment confirmation is pending. Check again before making another payment.' });
        } finally { setBusy(false); }
      },
      modal: { ondismiss: () => {
        if (verifying || paymentFailed) return;
        setBusy(false);
        setFailedOrder({ orderId: data.orderId });
        setNotice({ severity: 'info', message: 'Checkout closed. You can continue payment for this order whenever you are ready.' });
      } }
    });
    checkout.on('payment.failed', async failure => {
      paymentFailed = true;
      checkout.close();
      setFailedOrder({ orderId: data.orderId });
      setNotice({ severity: 'error', message: 'Payment failed. Would you like to try again?' });
      try {
        const paymentId = failure.error?.metadata?.payment_id;
        if (paymentId) await request('/api/orders/' + data.orderId + '/payment-failure', { paymentId });
      } catch (error) {
        setNotice({ severity: 'error', message: 'Payment failed in checkout. Server confirmation is pending; you can retry or check the order shortly.' });
      } finally { setBusy(false); onOrderCreated(); }
    });
    checkout.open();
  }

  async function retry(order) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const data = await request('/api/orders/' + order.orderId + '/retry', {});
      openCheckout(data);
    } catch (error) { setBusy(false); setNotice({ severity: 'error', message: error.message }); }
  }

  async function checkout() {
    setBusy(true);
    setNotice(null);
    try {
      const items = Object.entries(cart).filter(([, quantity]) => quantity > 0).map(([product, quantity]) => ({ product, quantity }));
      const data = await request('/api/orders/checkout', { items });
      onOrderCreated();
      openCheckout(data);
    } catch (error) { setBusy(false); setNotice({ severity: 'error', message: error.message }); }
  }

  const selected = products.filter(item => cart[item.product] > 0);
  const total = selected.reduce((sum, item) => sum + item.unitAmount * cart[item.product], 0);

  return <Box>
    {notice && <Alert severity={notice.severity} sx={{ mb: 3 }} onClose={() => setNotice(null)}
      action={failedOrder && !pendingPayment ? <Button color="inherit" disabled={busy} onClick={() => retry(failedOrder)}>Retry payment</Button> : undefined}>
      {notice.message}
    </Alert>}
    {pendingPayment && <Button sx={{ mb: 2 }} disabled={busy} variant="outlined" onClick={async () => {
      setBusy(true);
      try { await confirm(pendingPayment.orderId, pendingPayment.result); }
      catch (error) { setNotice({ severity: 'warning', message: error.message }); }
      finally { setBusy(false); }
    }}>Check payment confirmation</Button>}
    <Grid container spacing={3}>
      <Grid item xs={12} md={8}>
        <Typography variant="h5" fontWeight={700} sx={{ mb: 2 }}>Build your next order</Typography>
        <Grid container spacing={2}>
          {products.map((item, index) => <Grid item xs={12} sm={6} key={item.product}>
            <Paper variant="outlined" sx={{ p: 2.5, height: '100%', borderColor: cart[item.product] ? 'primary.main' : 'divider',
              background: cart[item.product] ? '#f0f8f5' : '#fff', transition: 'border-color .2s' }}>
              <Box sx={{ width: 48, height: 48, bgcolor: ['#e5ecef', '#f4e8dc', '#e5eee5', '#ebe7f3'][index % 4],
                borderRadius: 2, display: 'grid', placeItems: 'center', mb: 2 }}>
                <Typography fontWeight={800} color="text.secondary">{item.product.slice(0, 2).toUpperCase()}</Typography>
              </Box>
              <Typography variant="h6">{item.product}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ minHeight: 40 }}>{descriptions[item.product]}</Typography>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 2 }}>
                <Typography fontWeight={700}>{money(item.unitAmount)}</Typography>
                <Button size="small" variant={cart[item.product] ? 'outlined' : 'contained'} disabled={busy || cart[item.product] >= 10}
                  onClick={() => setCart({ ...cart, [item.product]: (cart[item.product] || 0) + 1 })}>
                  {cart[item.product] ? 'Add another' : 'Add to order'}
                </Button>
              </Stack>
            </Paper>
          </Grid>)}
        </Grid>
      </Grid>
      <Grid item xs={12} md={4}>
        <Paper sx={{ p: 3, position: { md: 'sticky' }, top: 24 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="h6">Your order</Typography><Chip size="small" label={selected.length + ' products'} />
          </Stack>
          {!selected.length && <Typography color="text.secondary" sx={{ py: 4 }}>Choose a few things you like. They will appear here.</Typography>}
          {selected.map(item => <Box key={item.product} sx={{ py: 2 }}>
            <Stack direction="row" justifyContent="space-between"><Typography>{item.product}</Typography>
              <Typography fontWeight={600}>{money(item.unitAmount * cart[item.product])}</Typography></Stack>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
              <TextField size="small" type="number" label="Quantity" value={cart[item.product]} disabled={busy} sx={{ width: 100 }}
                inputProps={{ min: 1, max: 10 }} onChange={event => {
                  const value = Number(event.target.value);
                  if (Number.isInteger(value) && value >= 1 && value <= 10) setCart({ ...cart, [item.product]: value });
                }} />
              <Button size="small" disabled={busy} onClick={() => { const next = { ...cart }; delete next[item.product]; setCart(next); }}>Remove</Button>
            </Stack>
          </Box>)}
          <Divider sx={{ my: 2 }} />
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 3 }}>
            <Typography>Total</Typography><Typography variant="h5" fontWeight={800}>{money(total)}</Typography>
          </Stack>
          <Button fullWidth size="large" variant="contained" disabled={busy || !selected.length} onClick={checkout}>
            {busy ? 'Please wait…' : 'Continue to payment'}
          </Button>
          <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1.5 }}>Secure checkout with Razorpay</Typography>
        </Paper>
      </Grid>
    </Grid>
  </Box>;
}
