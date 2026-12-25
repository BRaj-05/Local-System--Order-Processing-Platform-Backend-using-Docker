import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { api } from '../../api';

export default function Team({ token, currentUser }) {
  const [result, setResult] = useState({ users: [], pages: 0 });
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api('/api/admin/users?page=' + page, token).then(data => { if (active) setResult(data); })
      .catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [token, page]);

  async function save() {
    setBusy(true); setError('');
    try {
      await api('/api/admin/users/' + pending.user._id + '/role', token, {
        method: 'PATCH', body: { role: pending.role, currentRole: pending.user.role }
      });
      setResult(await api('/api/admin/users?page=' + page, token));
      setPending(null);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <Paper sx={{ p: 3 }}>
    <Typography variant="h6">Account access</Typography>
    <Typography color="text.secondary" variant="body2" sx={{ mt: 1, mb: 3 }}>Changing a role closes that account's sessions. Administrator accounts are protected.</Typography>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {pending && <Alert severity="warning" sx={{ mb: 2 }}>
      Assign {pending.role.toLowerCase()} access to {pending.user.email}?
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}><Button disabled={busy} onClick={save}>Confirm role change</Button>
        <Button disabled={busy} onClick={() => setPending(null)}>Cancel</Button></Stack>
    </Alert>}
    {result.users.map(user => <Box key={user._id} sx={{ py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <div><Typography sx={{ overflowWrap: 'anywhere' }}>{user.email}{user._id === currentUser.id ? ' (you)' : ''}</Typography>
          <Typography variant="caption" color="text.secondary">Joined {new Date(user.createdAt).toLocaleDateString()} · {user.roleHistory?.length || 0} recorded role changes</Typography></div>
        <TextField select size="small" label="Role" value={user.role} disabled={busy || user.role === 'ADMIN'} sx={{ width: 170 }}
          onChange={event => setPending({ user, role: event.target.value })}>
          {['CUSTOMER', 'SUPPORT', 'ADMIN'].map(role => <MenuItem key={role} value={role}>{role}</MenuItem>)}
        </TextField>
      </Stack>
    </Box>)}
    <Stack direction="row" justifyContent="flex-end" spacing={2} sx={{ mt: 2 }}>
      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <Typography sx={{ alignSelf: 'center' }}>Page {page}</Typography>
      <Button disabled={page >= result.pages} onClick={() => setPage(page + 1)}>Next</Button>
    </Stack>
  </Paper>;
}
