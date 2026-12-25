import React from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Chip,
  Button,
  Typography,
} from '@mui/material';

const OrderTable = ({ orders, onRetry, onSelect, currentUser }) => {
  const getStatusColor = (status) => {
    switch (status) {
      case 'PROCESSED':
        return 'success';
      case 'FAILED':
      case 'PAYMENT_FAILED':
        return 'error';
      case 'PENDING':
      case 'PAYMENT_PENDING':
        return 'warning';
      default:
        return 'default';
    }
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleString();
  };

  return (
    <TableContainer component={Paper}>
      <Table aria-label="Orders">
        <caption style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }}>
          Orders with payment, fulfillment, and timeline actions
        </caption>
        <TableHead>
          <TableRow>
            <TableCell>Order ID</TableCell>
            <TableCell>Product</TableCell>
            <TableCell>Quantity</TableCell>
            <TableCell>Total</TableCell>
            <TableCell>Payment</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Created At</TableCell>
            <TableCell>Processed/Failed At</TableCell>
            <TableCell>Action</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {orders.map((order) => (
            <TableRow key={order._id}>
              <TableCell sx={{ maxWidth: 200, overflowWrap: 'anywhere', fontFamily: 'monospace', fontSize: 12 }}>
                <Button onClick={() => onSelect(order)} sx={{ p: 0, textAlign: 'left', overflowWrap: 'anywhere', font: 'inherit' }}>{order.orderId}</Button>
              </TableCell>
              <TableCell sx={{ minWidth: 160 }}>{(order.items?.length ? order.items : [{ product: order.product, quantity: order.quantity }]).map(item =>
                <Typography key={item.product} variant="body2">{item.product} × {item.quantity}</Typography>)}</TableCell>
              <TableCell>{order.quantity}</TableCell>
              <TableCell>{new Intl.NumberFormat('en-IN', { style: 'currency', currency: (order.currency || 'INR').toUpperCase() }).format((order.amountTotal || 0) / 100)}</TableCell>
              <TableCell><Chip label={order.paymentStatus || 'UNKNOWN'} color={order.paymentStatus === 'PAID' ? 'success' : order.paymentStatus === 'FAILED' ? 'error' : 'default'} size="small" /></TableCell>
              <TableCell>
                <Chip 
                  label={order.status === 'PAYMENT_FAILED' ? 'Payment failed' : order.status.replaceAll('_', ' ')}
                  color={getStatusColor(order.status)}
                  size="small"
                />
              </TableCell>
              <TableCell>{formatDate(order.createdAt)}</TableCell>
              <TableCell>
                {order.processedAt ? formatDate(order.processedAt) : 
                 order.failedAt ? formatDate(order.failedAt) : '-'}
              </TableCell>
              <TableCell>{order.userId === currentUser.id && order.paymentStatus !== 'PAID' && ['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(order.status) && order.razorpayOrderId &&
                <Button size="small" onClick={() => onRetry(order)} sx={{ whiteSpace: 'nowrap' }}>{order.status === 'PAYMENT_FAILED' ? 'Retry payment' : 'Continue payment'}</Button>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

export default OrderTable; 
