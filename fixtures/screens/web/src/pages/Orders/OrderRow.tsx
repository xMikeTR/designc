import React from 'react';

export const OrderRow = ({ id }: { id: string }) => (
  <li>
    <a href={`/orders/${id}`}>Order {id}</a>
  </li>
);
