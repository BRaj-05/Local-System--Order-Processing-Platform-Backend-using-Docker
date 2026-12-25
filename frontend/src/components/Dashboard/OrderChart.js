import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';

const OrderChart = ({ orders }) => {
  // Process orders data for the chart
  const processChartData = () => {
    const productQuantities = {};
    orders.forEach(order => {
      const items = order.items?.length ? order.items : [{ product: order.product, quantity: order.quantity }];
      items.forEach(item => { productQuantities[item.product] = (productQuantities[item.product] || 0) + item.quantity; });
    });

    return Object.entries(productQuantities).map(([product, quantity]) => ({
      product,
      quantity,
    }));
  };

  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={processChartData()}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="product" />
        <YAxis />
        <Tooltip />
        <Legend />
        <Bar dataKey="quantity" fill="#136c60" radius={[6, 6, 0, 0]} name="Quantity Ordered" />
      </BarChart>
    </ResponsiveContainer>
  );
};

export default OrderChart; 