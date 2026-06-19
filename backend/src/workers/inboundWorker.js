require('dotenv').config();
const logger = require('../middleware/logger');
const { connectDb } = require('../services/dbService');
const { connectRedis, readFromStream, acknowledgeMessage, publishToStream, retryPendingMessages, STREAMS, GROUPS } = require('../services/redisService');
const { updateOrderStatus } = require('../services/orderService');

const CONSUMER_NAME = `inbound-worker-${process.env.HOSTNAME || process.pid}`;
const RETRY_INTERVAL_MS = 30000; // Retry stuck messages every 30 seconds

// ── Inbound Worker ────────────────────────────────────────────────────────────
// Reads from orderflow:inbound stream
// Validates order, updates status to PROCESSING, pushes to outbound stream
async function processMessage({ id, message }) {
  logger.info({ message: 'Processing inbound message', streamId: id, orderId: message.orderId });

  try {
    // Simulate validation (in real world: check inventory, fraud detection, etc.)
    const items = JSON.parse(message.items);
    if (!items || items.length === 0) {
      throw new Error('Order has no items');
    }

    // Update order to PROCESSING
    await updateOrderStatus(message.orderId, 'PROCESSING');

    // Push enriched event to OUTBOUND stream
    await publishToStream(STREAMS.OUTBOUND, {
      orderId: message.orderId,
      userId: message.userId,
      userEmail: message.userEmail,
      items: message.items,
      totalAmount: message.totalAmount,
      validatedAt: new Date().toISOString(),
      nextStatus: 'COMPLETED',
    });

    logger.info({ message: 'Order pushed to outbound stream', orderId: message.orderId });

    // Acknowledge the inbound message (tell Redis we're done with it)
    await acknowledgeMessage(STREAMS.INBOUND, GROUPS.INBOUND, id);

  } catch (err) {
    logger.error({ message: 'Inbound processing failed', streamId: id, orderId: message.orderId, error: err.message });

    // Update to FAILED but don't ACK — let it sit in pending for retry
    await updateOrderStatus(message.orderId, 'FAILED', { errorMsg: err.message });
    await acknowledgeMessage(STREAMS.INBOUND, GROUPS.INBOUND, id); // ACK to avoid infinite retry
  }
}

// ── Main Loop ─────────────────────────────────────────────────────────────────
async function run() {
  logger.info({ message: 'Inbound worker starting', consumer: CONSUMER_NAME });

  await connectDb();
  await connectRedis();

  logger.info({ message: 'Inbound worker ready, listening on stream', stream: STREAMS.INBOUND });

  let lastRetryAt = 0;

  while (true) {
    try {
      // Normal read — blocks up to 2s waiting for new messages
      const messages = await readFromStream(STREAMS.INBOUND, GROUPS.INBOUND, CONSUMER_NAME, {
        count: 10,
        blockMs: 2000,
      });

      for (const msg of messages) {
        await processMessage(msg);
      }

      // Periodically retry stuck pending messages (XAUTOCLAIM pattern)
      const now = Date.now();
      if (now - lastRetryAt > RETRY_INTERVAL_MS) {
        const stuck = await retryPendingMessages(STREAMS.INBOUND, GROUPS.INBOUND, CONSUMER_NAME, 60000);
        if (stuck.length > 0) {
          logger.warn({ message: 'Reclaiming stuck messages', count: stuck.length });
          for (const msg of stuck) await processMessage(msg);
        }
        lastRetryAt = now;
      }

    } catch (err) {
      logger.error({ message: 'Inbound worker loop error', error: err.message });
      await new Promise((r) => setTimeout(r, 5000)); // Wait before retry
    }
  }
}

module.exports = { run };
