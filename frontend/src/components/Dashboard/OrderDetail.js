import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, TextField, Typography } from '@mui/material';
import { api } from '../../api';

export default function OrderDetail({ orderId, token, staff, onClose, onChanged }) {
  const [order, setOrder] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setOrder(null); setError(''); setNote('');
    if (!orderId) return;
    let active = true;
    api('/api/orders/' + orderId, token).then(data => { if (active) setOrder(data.order); })
      .catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [orderId, token]);

  async function action(name, body) {
    setBusy(true); setError('');
    try {
      await api('/api/orders/' + orderId + '/' + name, token, { method: 'POST', body });
      setOrder((await api('/api/orders/' + orderId, token)).order);
      setNote('');
      onChanged();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <Dialog open={Boolean(orderId)} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
    <DialogTitle>Order details</DialogTitle>
    <DialogContent>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!order && !error && <Typography>Loading order…</Typography>}
      {order && <>
        <Typography variant="caption" sx={{ overflowWrap: 'anywhere', fontFamily: 'monospace' }}>{order.orderId}</Typography>
        <Stack direction="row" spacing={1} sx={{ my: 2 }}><Chip label={order.status.replaceAll('_', ' ')} size="small" />
          <Chip label={order.paymentStatus} color={order.paymentStatus === 'PAID' ? 'success' : 'default'} size="small" /></Stack>
        {(order.items?.length ? order.items : [{ product: order.product, quantity: order.quantity }]).map(item =>
          <Typography key={item.product}>{item.product} × {item.quantity}</Typography>)}
        <Typography variant="h6" sx={{ my: 2 }}>{new Intl.NumberFormat('en-IN', { style: 'currency', currency: order.currency.toUpperCase() }).format(order.amountTotal / 100)}</Typography>
        <Divider sx={{ mb: 2 }} />
        <Typography variant="h6" sx={{ mb: 2 }}>Order timeline</Typography>
        {order.timeline?.map((event, index) => <Box key={index} sx={{ borderLeft: '2px solid #d6dfd6', pl: 2, pb: 2 }}>
          <Typography variant="caption" color="text.secondary">{new Date(event.at).toLocaleString()} · {event.actor}</Typography>
          <Typography variant="body2">{event.message}</Typography>
        </Box>)}
        {staff && <>
          <TextField multiline minRows={2} fullWidth label="Customer-visible order note" value={note}
            inputProps={{ maxLength: 500 }} onChange={event => setNote(event.target.value)} />
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button variant="contained" disabled={busy || !note.trim()} onClick={() => action('notes', { message: note })}>Add note</Button>
            {order.paymentStatus === 'PAID' && order.status === 'PENDING' &&
              <Button variant="outlined" disabled={busy} onClick={() => action('resume', {})}>Resume processing</Button>}
          </Stack>
        </>}
      </>}
    </DialogContent>
    <DialogActions><Button disabled={busy} onClick={onClose}>Close</Button></DialogActions>
  </Dialog>;
}
