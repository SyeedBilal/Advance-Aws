import { useState } from 'react';
import { useOrders } from '../hooks/useOrders';
import OrderForm from '../components/OrderForm';
import OrderList from '../components/OrderList';

export default function Orders() {
  const [statusFilter, setStatusFilter] = useState('');
  const { orders, loading, error, refetch } = useOrders(statusFilter ? { status: statusFilter } : {});

  const statusOptions = ['', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'TIMED_OUT'];

  return (
    <div>
      <div className="page-header">
        <h2>📦 Orders</h2>
        <p>Place orders and watch them move through the Redis Streams pipeline in real-time</p>
      </div>

      {/* Create Order */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="section-title">🚀 Place New Order</div>
        <OrderForm onOrderCreated={refetch} />
      </div>

      {/* Order List */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div className="section-title" style={{ marginBottom: 0 }}>
            📋 Order History
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ width: 160, padding: '6px 12px', fontSize: 13 }}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s}>{s || 'All Statuses'}</option>
              ))}
            </select>
            <button className="btn btn-ghost" onClick={refetch} style={{ padding: '6px 14px', fontSize: 13 }}>
              ↻ Refresh
            </button>
          </div>
        </div>
        <OrderList orders={orders} loading={loading} error={error} />
      </div>
    </div>
  );
}
