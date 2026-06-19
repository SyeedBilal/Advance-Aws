export default function StatusBadge({ status }) {
  const labels = {
    PENDING:    'Pending',
    PROCESSING: 'Processing',
    COMPLETED:  'Completed',
    FAILED:     'Failed',
    TIMED_OUT:  'Timed Out',
  };

  return (
    <span className={`badge ${status}`}>
      <span className="badge-dot" />
      {labels[status] || status}
    </span>
  );
}
