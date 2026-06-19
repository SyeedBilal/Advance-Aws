const express = require('express');
const { query } = require('../services/dbService');
const { getStreamLength, getPendingCount, STREAMS, GROUPS } = require('../services/redisService');

const router = express.Router();

// ── GET /health ───────────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  const checks = {};
  let healthy = true;

  // PostgreSQL check
  try {
    await query('SELECT 1');
    checks.postgres = { status: 'ok' };
  } catch (err) {
    checks.postgres = { status: 'error', message: err.message };
    healthy = false;
  }

  // Redis / Stream check
  try {
    const inboundLength = await getStreamLength(STREAMS.INBOUND);
    const outboundLength = await getStreamLength(STREAMS.OUTBOUND);
    const inboundPending = await getPendingCount(STREAMS.INBOUND, GROUPS.INBOUND);
    const outboundPending = await getPendingCount(STREAMS.OUTBOUND, GROUPS.OUTBOUND);
    checks.redis = {
      status: 'ok',
      streams: {
        inbound: { length: inboundLength, pending: inboundPending },
        outbound: { length: outboundLength, pending: outboundPending },
      },
    };
  } catch (err) {
    checks.redis = { status: 'error', message: err.message };
    healthy = false;
  }

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    checks,
  });
});

module.exports = router;
