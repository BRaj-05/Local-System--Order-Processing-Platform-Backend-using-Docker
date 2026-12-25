import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Grid, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { io } from 'socket.io-client';
import { api } from '../../api';
import OrderTable from './OrderTable';
import OrderDetail from './OrderDetail';
import Team from './Team';
import NotificationHistory from './NotificationHistory';
import MockOrderForm from '../MockOrderForm/MockOrderForm';
import './workspace.css';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value / 100);
const statuses = ['ALL', 'PAYMENT_PENDING', 'PAYMENT_FAILED', 'PENDING', 'PROCESSED', 'FAILED'];

export default function Dashboard({ token, user, onLogout }) {
  const staff = ['SUPPORT', 'ADMIN'].includes(user.role);
  const [view, setView] = useState('Overview');
  const [orders, setOrders] = useState([]);
  const [overview, setOverview] = useState({});
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [retryOrder, setRetryOrder] = useState(null);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const sequence = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const [list, summary] = await Promise.all([
        api('/api/orders?' + new URLSearchParams({ status, q: query, page, limit: 12 }), token),
        api('/api/overview', token)
      ]);
      if (current !== sequence.current) return;
      setOrders(list.orders);
      setTotal(list.total);
      setPages(list.pages);
      setOverview(summary.overview);
      setError('');
    } catch (failure) { if (current === sequence.current) setError(failure.message); }
    finally { if (current === sequence.current) setLoading(false); }
  }, [token, page, status, query]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { clearInterval(timer); sequence.current++; };
  }, [refresh]);
  useEffect(() => {
    const socket = io(process.env.REACT_APP_API_URL || window.location.origin, { auth: { token } });
    socket.on('connect', () => { setConnected(true); refreshRef.current(); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));
    ['orderProcessed', 'orderFailed', 'orderCreated'].forEach(event => socket.on(event, () => refreshRef.current()));
    return () => socket.close();
  }, [token]);

  function retry(order) {
    setRetryOrder({ ...order });
    setView('New order');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const nav = ['Overview', 'Orders', 'New order', 'Email logs', ...(user.role === 'ADMIN' ? ['Team'] : [])];
  const title = {
    Overview: staff ? 'Your operation, at a glance.' : 'Everything in good order.',
    Orders: staff ? 'The order book.' : 'Your order book.',
    'New order': 'Make room for something new.', 'Email logs': 'Every message accounted for.', Team: 'The people behind the work.'
  };
  return <Box className="workspace">
    <aside className="sidebar">
      <div className="wordmark">orderdesk<span> /</span></div>
      <Typography className="sidebar-caption">{staff ? 'OPERATIONS WORKSPACE' : 'CUSTOMER WORKSPACE'}</Typography>
      <nav aria-label="Workspace">
        {nav.map((item, index) => <button key={item} className={view === item ? 'nav-item active' : 'nav-item'} aria-current={view === item ? 'page' : undefined} onClick={() => setView(item)}>
          <span className="nav-symbol" aria-hidden="true">{['◷', '≡', '+', '↗', '⊞'][index]}</span>{item}
        </button>)}
      </nav>
      <div className="sidebar-footer">
        <Chip size="small" label={user.role.toLowerCase()} sx={{ bgcolor: '#314944', color: '#dbe7df', mb: 1 }} />
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere', color: '#dbe7df', mb: 2 }}>{user.email}</Typography>
        <Button onClick={onLogout} size="small" sx={{ color: '#dbe7df', p: 0 }}>Sign out →</Button>
      </div>
    </aside>
    <main className="workspace-main">
      <header className="workspace-header">
        <Typography variant="body2" color="text.secondary">Workspace / {view}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <span className={connected ? 'live-dot online' : 'live-dot'} />
          <Typography variant="caption" color="text.secondary">{connected ? 'Live updates' : 'Refreshing every 5s'}</Typography>
        </Stack>
      </header>
      <div className="page-heading">
        <div><Typography variant="overline" color="secondary">{staff ? 'ORDER OPERATIONS' : 'YOUR ACCOUNT'}</Typography>
          <Typography component="h1" className="page-title">{title[view]}</Typography>
        </div>
        {view !== 'New order' && <Button variant="contained" onClick={() => setView('New order')}>+ New order</Button>}
      </div>
      {error && <Alert severity="error" sx={{ mb: 3 }} action={<Button color="inherit" onClick={refresh}>Try again</Button>}>{error}</Alert>}
      {view === 'New order' && <MockOrderForm token={token} user={user} retryOrder={retryOrder} onOrderCreated={refresh} />}
      {view === 'Email logs' && <NotificationHistory token={token} />}
      {view === 'Team' && user.role === 'ADMIN' && <Team token={token} currentUser={user} />}
      {['Overview', 'Orders'].includes(view) && <>
        {view === 'Overview' && <>
          <Grid container spacing={2} sx={{ mb: 4 }}>
            {[
              ['Orders', overview.total || 0, 'Across your accessible history'],
              ['Captured payments', money(overview.capturedAmount || 0), 'Includes paid fulfillment failures'],
              ['Completed', overview.processed || 0, 'Successfully processed orders'],
              ['Needs attention', overview.needsAttention || 0, 'Paid orders pending or failed']
            ].map(([label, value, hint]) => <Grid item xs={6} lg={3} key={label}>
              <Paper className="metric-card"><Typography color="text.secondary" variant="body2">{label}</Typography>
                <Typography className="metric-value">{value}</Typography><Typography variant="caption" color="text.secondary">{hint}</Typography>
              </Paper>
            </Grid>)}
          </Grid>
          <Paper className="workspace-note" sx={{ mb: 4 }}>
            <Typography variant="h6">{overview.needsAttention ? 'A few orders need a closer look.' : 'A clear view of your next step.'}</Typography>
            <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>
              {staff ? 'Open an order to inspect its payment and processing timeline, leave a customer-visible note, or recover a paid order waiting for processing.' :
                'Continue an unfinished payment, review the items in an order, or follow its payment and email history.'}
            </Typography>
          </Paper>
        </>}
        <Paper sx={{ overflow: 'hidden' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ p: 3 }} justifyContent="space-between">
            <div><Typography variant="h6">{staff ? 'All orders' : 'My orders'}</Typography>
              <Typography variant="caption" color="text.secondary">{total} matching orders</Typography></div>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" label="Search order ID or product" value={search} onChange={event => setSearch(event.target.value)} />
              <TextField select label="Status" size="small" value={status} sx={{ minWidth: 180 }}
                onChange={event => { setStatus(event.target.value); setPage(1); }}>
                {statuses.map(value => <MenuItem key={value} value={value}>{value.replaceAll('_', ' ')}</MenuItem>)}
              </TextField>
            </Stack>
          </Stack>
          {loading ? <Box sx={{ p: 4 }}><CircularProgress size={24} /></Box> :
            orders.length ? <OrderTable orders={orders} onRetry={retry} onSelect={order => setSelected(order.orderId)} currentUser={user} /> :
              <Box sx={{ p: 5 }}><Typography variant="h6">No orders here yet.</Typography><Typography color="text.secondary">Try a different filter or start a new order.</Typography></Box>}
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">Page {page} of {Math.max(pages, 1)}</Typography>
            <Stack direction="row" spacing={1}><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></Stack>
          </Stack>
        </Paper>
      </>}
      <OrderDetail orderId={selected} token={token} staff={staff} onClose={() => setSelected(null)} onChanged={refresh} />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 5 }}>Orderdesk / Orders, payments & communication</Typography>
    </main>
  </Box>;
}
