import React, { useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Container, TextField, Typography } from '@mui/material';

const API_URL = process.env.REACT_APP_API_URL || '';

export default function AuthPanel({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch(`${API_URL}/api/auth/${mode}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Backend unavailable. Start npm run dev in the backend folder and try again.');
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Authentication failed');
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof TypeError
        ? 'Could not reach the backend. Start npm run dev in the backend folder, then try again.'
        : err.message);
    }
    finally { setBusy(false); }
  }

  return (
    <Container maxWidth="sm" sx={{ py: { xs: 4, md: 12 } }}>
      <Card><CardContent sx={{ p: 4}}>
        <Typography variant="overline" color="secondary">ORDERS / PAYMENTS / COMMUNICATION</Typography>
        <Typography variant="h3" sx={{ fontFamily: 'Georgia, serif', letterSpacing: '-2px', mt: 2, mb: 3 }}>orderdesk /</Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          {mode === 'login' ? 'Sign in to manage your orders.' : 'Create an account to try checkout.'}
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField fullWidth required type="email" label="Email" autoComplete="email" value={email}
            onChange={event => setEmail(event.target.value)} sx={{ mb: 2 }} />
          <TextField fullWidth required type="password" label="Password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            inputProps={{ minLength: mode === 'register' ? 12 : 1, maxLength: 128 }} value={password}
            onChange={event => setPassword(event.target.value)} sx={{ mb: 2 }} />
          {mode === 'register' && <Typography variant="caption" display="block" sx={{ mb: 2 }}>
            Use at least 12 characters. Choose a unique passphrase for your account.
          </Typography>}
          <Button fullWidth variant="contained" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </Button>
        </Box>
        <Button sx={{ mt: 2 }} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}
        </Button>
      </CardContent></Card>
    </Container>
  );
}
