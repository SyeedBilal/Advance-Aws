import { useState } from 'react';
import Dashboard from './pages/Dashboard';
import Orders from './pages/Orders';

const NAV = [
  { id: 'dashboard', icon: '📊', label: 'Dashboard' },
  { id: 'orders',    icon: '📦', label: 'Orders' },
];

export default function App() {
  const [page, setPage] = useState('dashboard');

  return (
    <div className="app-layout">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <h1>OrderFlow</h1>
          <p>AWS DevOps Practice</p>
        </div>

        <nav className="sidebar-nav">
          {NAV.map((item) => (
            <button
              key={item.id}
              id={`nav-${item.id}`}
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              onClick={() => setPage(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="env-badge">
            <span className="env-dot" />
            {import.meta.env.MODE === 'production' ? 'AWS' : 'Docker'}
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-muted)' }}>
            API: {import.meta.env.VITE_API_URL || 'localhost:4000'}
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="main-content">
        {page === 'dashboard' && <Dashboard />}
        {page === 'orders' && <Orders />}
      </main>
    </div>
  );
}
