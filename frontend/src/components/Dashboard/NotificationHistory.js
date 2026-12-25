import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
const API_URL = process.env.REACT_APP_API_URL || '';

export default function NotificationHistory({ token }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ notifications: [], pages: 0 });
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const response = await fetch(API_URL + '/api/notifications?page=' + page + '&status=' + status, {
          headers: { Authorization: 'Bearer ' + token }
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load notification logs');
        if (active) { setResult(data); setError(''); }
      } catch (failure) { if (active) setError(failure.message); }
    }
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [token, page, status]);

  return <Paper sx={{ p: 2 }}>
    <Typography variant="h6" gutterBottom>Email delivery logs</Typography>
    <TextField select size="small" label="Delivery status" value={status} sx={{ minWidth: 180, mb: 2 }}
      onChange={event => { setStatus(event.target.value); setPage(1); }}>
      {['', 'QUEUED', 'RETRYING', 'SENT', 'FAILED'].map(value =>
        <MenuItem key={value} value={value}>{value || 'All'}</MenuItem>)}
    </TextField>
    {error && <Alert severity="error">{error}</Alert>}
    {!result.notifications.length && !error && <Typography color="text.secondary">Email history appears after an order is processed.</Typography>}
    {result.notifications.map(record => <Box key={record._id} sx={{ borderTop: '1px solid', borderColor: 'divider', py: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography sx={{ overflowWrap: 'anywhere' }}>{record.orderId}</Typography>
        <Chip size="small" label={record.status} color={record.status === 'SENT' ? 'success' : record.status === 'FAILED' ? 'error' : 'default'} />
      </Stack>
      <Typography variant="body2">{record.recipient} · {record.attempts} delivery attempts</Typography>
      {record.history?.map((entry, index) => <Typography key={index} variant="body2" color="text.secondary">
        {new Date(entry.at).toLocaleString()} — {entry.message}
      </Typography>)}
    </Box>)}
    <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <Typography sx={{ alignSelf: 'center' }}>Page {page}</Typography>
      <Button disabled={page >= result.pages} onClick={() => setPage(page + 1)}>Next</Button>
    </Stack>
  </Paper>;
}
