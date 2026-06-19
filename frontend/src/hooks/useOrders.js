import { useState, useEffect, useCallback } from 'react';
import { ordersApi } from '../api/client';

export function useOrders(params = {}) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchOrders = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await ordersApi.list(params);
      setOrders(data.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [JSON.stringify(params)]);

  useEffect(() => {
    fetchOrders();
    // Poll every 3 seconds to see status changes as workers process streams
    const interval = setInterval(fetchOrders, 3000);
    return () => clearInterval(interval);
  }, [fetchOrders]);

  return { orders, loading, error, refetch: fetchOrders };
}

export function useOrderStats(orders) {
  return {
    total: orders.length,
    pending: orders.filter((o) => o.status === 'PENDING').length,
    processing: orders.filter((o) => o.status === 'PROCESSING').length,
    completed: orders.filter((o) => o.status === 'COMPLETED').length,
    failed: orders.filter((o) => o.status === 'FAILED').length,
    timedOut: orders.filter((o) => o.status === 'TIMED_OUT').length,
  };
}
