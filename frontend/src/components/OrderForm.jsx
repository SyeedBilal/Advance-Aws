import { useState } from 'react';
import { ordersApi } from '../api/client';

const SAMPLE_PRODUCTS = [
  { name: 'AWS EC2 Instance', price: 29.99 },
  { name: 'S3 Storage Plan', price: 9.99 },
  { name: 'RDS PostgreSQL', price: 49.99 },
  { name: 'ElastiCache Redis', price: 24.99 },
  { name: 'CloudFront CDN', price: 14.99 },
];

const defaultItem = () => ({ name: '', price: '', quantity: 1 });

export default function OrderForm({ onOrderCreated }) {
  const [userId, setUserId] = useState('user-001');
  const [userEmail, setUserEmail] = useState('demo@orderflow.dev');
  const [items, setItems] = useState([defaultItem()]);
  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);

  const total = items.reduce((sum, it) => sum + (parseFloat(it.price) || 0) * (parseInt(it.quantity) || 0), 0);

  function addItem() { setItems((prev) => [...prev, defaultItem()]); }

  function removeItem(i) {
    setItems((prev) => prev.filter((_, idx) => idx !== i));
  }

  function updateItem(i, field, value) {
    setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, [field]: value } : it));
  }

  function fillSample(i, productName) {
    const p = SAMPLE_PRODUCTS.find((s) => s.name === productName);
    if (p) updateItem(i, 'name', p.name) || updateItem(i, 'price', String(p.price));
    setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, name: p.name, price: String(p.price) } : it));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setAlert(null);

    const validItems = items.filter((it) => it.name && it.price && it.quantity);
    if (validItems.length === 0) {
      setAlert({ type: 'error', message: 'Add at least one item with name, price and quantity.' });
      setLoading(false);
      return;
    }

    try {
      const order = await ordersApi.create({
        userId,
        userEmail,
        items: validItems.map((it) => ({
          name: it.name,
          price: parseFloat(it.price),
          quantity: parseInt(it.quantity),
        })),
      });

      setAlert({ type: 'success', message: `✅ Order ${order.data.id.slice(0, 8)}… created! Watch it move through the stream below.` });
      setItems([defaultItem()]);
      onOrderCreated?.();
    } catch (err) {
      setAlert({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      {alert && (
        <div className={`alert alert-${alert.type}`} style={{ marginBottom: 20 }}>
          {alert.message}
        </div>
      )}

      <div className="form-grid" style={{ marginBottom: 20 }}>
        <div className="form-group">
          <label>User ID</label>
          <input
            id="userId"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="user-001"
            required
          />
        </div>
        <div className="form-group">
          <label>User Email</label>
          <input
            id="userEmail"
            type="email"
            value={userEmail}
            onChange={(e) => setUserEmail(e.target.value)}
            placeholder="user@example.com"
            required
          />
        </div>
      </div>

      <div className="section-title">Order Items</div>

      <div className="items-list">
        {items.map((item, i) => (
          <div key={i} className="item-row">
            <div className="form-group" style={{ margin: 0 }}>
              {i === 0 && <label>Product</label>}
              <select
                value={item.name}
                onChange={(e) => fillSample(i, e.target.value)}
              >
                <option value="">— Select product —</option>
                {SAMPLE_PRODUCTS.map((p) => (
                  <option key={p.name} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              {i === 0 && <label>Price ($)</label>}
              <input
                id={`item-price-${i}`}
                type="number"
                min="0"
                step="0.01"
                value={item.price}
                onChange={(e) => updateItem(i, 'price', e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              {i === 0 && <label>Qty</label>}
              <input
                id={`item-qty-${i}`}
                type="number"
                min="1"
                value={item.quantity}
                onChange={(e) => updateItem(i, 'quantity', e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn-remove"
              style={{ marginTop: i === 0 ? 22 : 0 }}
              onClick={() => removeItem(i)}
              disabled={items.length === 1}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      <button type="button" className="btn btn-ghost" style={{ marginBottom: 16 }} onClick={addItem}>
        + Add Item
      </button>

      <div className="total-display">
        Total: <strong>${total.toFixed(2)}</strong>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
        <button id="submit-order" type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? <><span className="spinner" /> Placing Order…</> : '🚀 Place Order'}
        </button>
      </div>
    </form>
  );
}
