import { useOrders, useOrderStats } from '../hooks/useOrders';
import { healthApi } from '../api/client';
import { useEffect, useState } from 'react';

export default function Dashboard() {
  const { orders } = useOrders();
  const stats = useOrderStats(orders);
  const [health, setHealth] = useState(null);

  useEffect(() => {
    healthApi.check().then(setHealth).catch(() => setHealth({ status: 'unreachable' }));
    const t = setInterval(() => {
      healthApi.check().then(setHealth).catch(() => setHealth({ status: 'unreachable' }));
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const statCards = [
    { label: 'Total Orders', value: stats.total, color: 'var(--accent)', sub: 'All time' },
    { label: 'Pending', value: stats.pending, color: 'var(--pending)', sub: 'In queue' },
    { label: 'Processing', value: stats.processing, color: 'var(--processing)', sub: 'In stream' },
    { label: 'Completed', value: stats.completed, color: 'var(--completed)', sub: 'Fulfilled' },
    { label: 'Failed', value: stats.failed, color: 'var(--failed)', sub: 'Errors' },
  ];

  return (
    <div>
      <div className="page-header">
        <h2>📊 Dashboard</h2>
        <p>Real-time view of order pipeline — data refreshes every 3 seconds</p>
      </div>

      {/* Stats */}
      <div className="stats-grid">
        {statCards.map((s) => (
          <div className="stat-card" key={s.label} style={{ '--stat-color': s.color }}>
            <div className="stat-label">{s.label}</div>
            <div className="stat-value">{s.value}</div>
            <div className="stat-sub">{s.sub}</div>
          </div>
        ))}
      </div>

      {/* System Health */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="section-title">⚡ System Health</div>
        {health ? (
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
            <HealthItem label="API" status={health.status === 'healthy' ? 'ok' : 'error'} />
            <HealthItem label="PostgreSQL" status={health.checks?.postgres?.status || '—'} />
            <HealthItem label="Redis" status={health.checks?.redis?.status || '—'} />
            {health.checks?.redis?.streams && (
              <>
                <HealthItem
                  label="Inbound Stream"
                  status="ok"
                  detail={`${health.checks.redis.streams.inbound.pending} pending`}
                />
                <HealthItem
                  label="Outbound Stream"
                  status="ok"
                  detail={`${health.checks.redis.streams.outbound.pending} pending`}
                />
              </>
            )}
          </div>
        ) : (
          <div className="loading-state"><div className="spinner" /></div>
        )}
      </div>

      {/* Architecture Topology */}
      <div className="card">
        <div className="section-title">🏗️ Order Pipeline Architecture</div>
        <div className="topology">
          <TopoNode icon="🌐" label="React UI" />
          <Arrow />
          <TopoNode icon="⚡" label="API (Node.js)" />
          <Arrow />
          <TopoNode icon="🗄️" label="PostgreSQL" />
          <div style={{ width: 40 }} />
          <TopoNode icon="⚡" label="API (Node.js)" />
          <Arrow />
          <TopoNode icon="📨" label="Inbound Stream" />
          <Arrow />
          <TopoNode icon="⚙️" label="Inbound Worker" />
          <Arrow />
          <TopoNode icon="📤" label="Outbound Stream" />
          <Arrow />
          <TopoNode icon="⚙️" label="Outbound Worker" />
          <Arrow />
          <TopoNode icon="🔔" label="EventBridge" />
          <Arrow />
          <TopoNode icon="λ" label="Lambda" />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 24, flexWrap: 'wrap', marginTop: 8 }}>
          {[
            { icon: '🐳', label: 'Phase 0: Docker' },
            { icon: '🖥️', label: 'Phase 1: EC2 + S3' },
            { icon: '🚢', label: 'Phase 2: ECS Fargate' },
          ].map((p) => (
            <span key={p.label} style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              {p.icon} {p.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function HealthItem({ label, status, detail }) {
  const ok = status === 'ok';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ fontSize: 18 }}>{ok ? '✅' : status === '—' ? '⏳' : '❌'}</span>
      <div>
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' }}>{label}</div>
        {detail && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{detail}</div>}
      </div>
    </div>
  );
}

function TopoNode({ icon, label }) {
  return (
    <div className="topo-node">
      <div className="topo-icon">{icon}</div>
      <div className="topo-label">{label}</div>
    </div>
  );
}

function Arrow() {
  return <div className="topo-arrow">→</div>;
}
