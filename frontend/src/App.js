import React, { useEffect, useState } from 'react';
import { Alert, Box, CircularProgress } from '@mui/material';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import Dashboard from './components/Dashboard/Dashboard';
import AuthPanel from './components/AuthPanel';

const API_URL = process.env.REACT_APP_API_URL || '';
const theme = createTheme({
  palette: { mode: 'light', primary: { main: '#244f43' }, secondary: { main: '#b06137' },
    background: { default: '#f5f3ed', paper: '#ffffff' }, text: { primary: '#192d30', secondary: '#647574' }, divider: '#e2e8e4' },
  typography: { fontFamily: '"Roboto", sans-serif', h6: { fontWeight: 700 }, button: { textTransform: 'none', fontWeight: 700 } },
  shape: { borderRadius: 10 },
  components: {
    MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' }, elevation1: { boxShadow: '0 3px 20px rgba(25,45,48,.045)', border: '1px solid #e2e8e4' } } },
    MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { borderRadius: 10, padding: '9px 18px' } } },
    MuiTableCell: { styleOverrides: { head: { backgroundColor: '#f1f5f2', color: '#647574', fontWeight: 700 }, root: { borderColor: '#edf0ec' } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 600, fontSize: '0.72rem' } } }
  }
});

function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [paymentMessage, setPaymentMessage] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') === 'success') setPaymentMessage('Payment confirmation received. Your order should now be processing.');
    if (params.get('payment') === 'cancelled') setPaymentMessage('Checkout was cancelled. Your order has not been submitted for processing.');
    if (params.has('payment')) window.history.replaceState({}, '', window.location.pathname);

    const token = localStorage.getItem('orderDemoToken');
    if (!token) { setLoading(false); return; }
    fetch(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async response => response.ok ? response.json() : Promise.reject())
      .then(data => setSession({ token, user: data.user }))
      .catch(() => localStorage.removeItem('orderDemoToken'))
      .finally(() => setLoading(false));
  }, []);

  function authenticated(data) {
    localStorage.setItem('orderDemoToken', data.token);
    setSession({ token: data.token, user: data.user });
  }
  useEffect(() => {
    function expire() { localStorage.removeItem('orderDemoToken'); setSession(null); }
    window.addEventListener('session-expired', expire);
    if (!session) return () => window.removeEventListener('session-expired', expire);
    const timer = setInterval(async () => {
      try {
        const response = await fetch(API_URL + '/api/auth/me', { headers: { Authorization: 'Bearer ' + session.token } });
        if (response.status === 401) expire();
      } catch { /* A brief network failure does not end a valid session. */ }
    }, 30000);
    return () => { clearInterval(timer); window.removeEventListener('session-expired', expire); };
  }, [session]);

  async function logout() {
    try {
      const response = await fetch(API_URL + '/api/auth/logout', {
        method: 'POST', headers: { Authorization: 'Bearer ' + session.token }
      });
      if (!response.ok && response.status !== 401) throw Error('Sign out failed');
      localStorage.removeItem('orderDemoToken');
      setSession(null);
    } catch { setPaymentMessage('Could not close your sessions. Try signing out again.'); }
  }

  return <ThemeProvider theme={theme}><CssBaseline />
    {loading ? <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}><CircularProgress /></Box> :
      !session ? <AuthPanel onAuthenticated={authenticated} /> : <>
        {paymentMessage && <Alert onClose={() => setPaymentMessage('')} severity="info">{paymentMessage}</Alert>}
        <Dashboard token={session.token} user={session.user} onLogout={logout} />
      </>}
  </ThemeProvider>;
}

export default App;
