const { createClient } = require('redis');
const logger = require('../middleware/logger');

// ── Stream Constants ──────────────────────────────────────────────────────────
const STREAMS = {
  INBOUND: 'orderflow:inbound',
  OUTBOUND: 'orderflow:outbound',
};

const GROUPS = {
  INBOUND: 'inbound-processors',
  OUTBOUND: 'outbound-processors',
};

// ── Redis Client ──────────────────────────────────────────────────────────────
// Swap REDIS_URL for ElastiCache endpoint — nothing else changes
let client;

async function connectRedis() {
  client = createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    socket: {
      reconnectStrategy: (retries) => Math.min(retries * 100, 3000),
    },
  });

  // Event listeners
  client.on('error', (err) => {
    logger.error({
      message: 'Redis error',
      error: err.message,
      code: err.code,
    });
  });

  client.on('reconnecting', () => {
    logger.warn({ message: 'Redis reconnecting...' });
  });

  client.on('ready', () => {
    logger.info({ message: 'Redis ready' });
  });

  client.on('connect', () => {
    logger.info({ message: 'Redis connected' });
  });

  await client.connect();

  // Get Redis info every 30 seconds
  setInterval(async () => {
    try {
      const info = await client.info('memory');
      const lines = info.split('\r\n');
      const memoryStats = {};
      lines.forEach(line => {
        const [key, value] = line.split(':');
        if (key && value) memoryStats[key] = value;
      });

      logger.debug({
        message: 'Redis memory stats',
        used_memory: memoryStats.used_memory,
        used_memory_peak: memoryStats.used_memory_peak,
        maxmemory: memoryStats.maxmemory,
      });
    } catch (err) {
      logger.error({ message: 'Failed to get Redis info', error: err.message });
    }
  }, 30000);

  // Ensure consumer groups exist (safe to call even if they already exist)
  await ensureConsumerGroups();

  return client;
}

async function ensureConsumerGroups() {
  for (const [stream, group] of [
    [STREAMS.INBOUND, GROUPS.INBOUND],
    [STREAMS.OUTBOUND, GROUPS.OUTBOUND],
  ]) {
    try {
      await client.xGroupCreate(stream, group, '$', { MKSTREAM: true });
      logger.info({ message: 'Consumer group created', stream, group });
    } catch (err) {
      if (err.message.includes('BUSYGROUP')) {
        logger.debug({ message: 'Consumer group already exists', stream, group });
      } else {
        throw err;
      }
    }
  }
}

// ── Publish to Stream ─────────────────────────────────────────────────────────
// Returns the stream entry ID (e.g., "1717000000000-0")
async function publishToStream(stream, fields) {
  const start = Date.now();
  try {
    const id = await client.xAdd(stream, '*', fields);
    const duration = Date.now() - start;

    if (logger.logRedis) {
      logger.logRedis('XADD', stream, id, duration);
    } else {
      logger.debug({
        message: 'Message published to stream',
        stream,
        messageId: id,
        duration,
      });
    }

    return id;
  } catch (err) {
    if (logger.logRedis) {
      logger.logRedis('XADD', stream, null, Date.now() - start, err);
    } else {
      logger.error({
        message: 'Failed to publish to stream',
        error: err.message,
        stream,
      });
    }
    throw err;
  }
}

// ── Read from Stream (Consumer Group) ────────────────────────────────────────
// Returns array of { id, message } objects
async function readFromStream(stream, group, consumer, { count = 10, blockMs = 2000 } = {}) {
  const results = await client.xReadGroup(
    group,
    consumer,
    [{ key: stream, id: '>' }],
    { COUNT: count, BLOCK: blockMs }
  );

  if (!results) return [];

  return results.flatMap(({ messages }) =>
    messages.map(({ id, message }) => ({ id, message }))
  );
}

// ── Acknowledge Message ───────────────────────────────────────────────────────
async function acknowledgeMessage(stream, group, id) {
  await client.xAck(stream, group, id);
  logger.debug({ message: 'Acknowledged stream message', stream, group, id });
}

// ── Get Pending Count ─────────────────────────────────────────────────────────
// Useful for CloudWatch custom metrics
async function getPendingCount(stream, group) {
  const info = await client.xPending(stream, group);
  return info.pending;
}

// ── Get Stream Length ─────────────────────────────────────────────────────────
async function getStreamLength(stream) {
  return client.xLen(stream);
}

// ── Retry Failed Messages (XPENDING pattern) ──────────────────────────────────
// Reads messages that have been pending > minIdleMs (not ACK'd)
async function retryPendingMessages(stream, group, consumer, minIdleMs = 60000, count = 10) {
  const pending = await client.xAutoClaim(stream, group, consumer, minIdleMs, '0-0', { COUNT: count });
  return pending.messages.map(({ id, message }) => ({ id, message }));
}

module.exports = {
  connectRedis,
  publishToStream,
  readFromStream,
  acknowledgeMessage,
  getPendingCount,
  getStreamLength,
  retryPendingMessages,
  STREAMS,
  GROUPS,
};
