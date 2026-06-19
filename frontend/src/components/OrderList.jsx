import StatusBadge from './StatusBadge';

export default function OrderList({ orders, loading, error }) {
  if (loading && orders.length === 0) {
    return (
      <div className="loading-state">
        <div className="spinner" />
        <span>Loading orders…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="alert alert-error">{error}</div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">📦</div>
        <h3>No orders yet</h3>
        <p>Place your first order to see it flow through the Redis Streams pipeline.</p>
      </div>
    );
  }

  return (
    <div className="table-wrapper">
      <table>
        <thead>
          <tr>
            <th>Order ID</th>
            <th>User</th>
            <th>Items</th>
            <th>Total</th>
            <th>Status</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <td>
                <span className="order-id">{order.id.slice(0, 8)}…</span>
              </td>
              <td>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{order.user_id}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{order.user_email}</div>
              </td>
              <td>
                <div className="item-tags">
                  {(Array.isArray(order.items) ? order.items : JSON.parse(order.items || '[]')).map((it, i) => (
                    <span key={i} className="item-tag">{it.name} ×{it.quantity}</span>
                  ))}
                </div>
              </td>
              <td>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--completed)' }}>
                  ${parseFloat(order.total_amount).toFixed(2)}
                </span>
              </td>
              <td>
                <StatusBadge status={order.status} />
              </td>
              <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {new Date(order.created_at).toLocaleString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
