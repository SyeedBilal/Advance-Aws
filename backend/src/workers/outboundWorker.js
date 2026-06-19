require('dotenv').config();
const logger = require('../middleware/logger');
const { connectDb } = require('../services/dbService');
const { connectRedis, readFromStream, acknowledgeMessage, retryPendingMessages, STREAMS, GROUPS } = require('../services/redisService');
const { updateOrderStatus } = require('../services/orderService');

// AWS EventBridge (optional — only when running on AWS)
let ebClient;
if (process.env.AWS_REGION) {
  const { EventBridgeClient, PutEventsCommand } = require('@aws-sdk/client-eventbridge');
  ebClient = new EventBridgeClient({ region: process.env.AWS_REGION });
}

const CONSUMER_NAME = `outbound-worker-${process.env.HOSTNAME || process.pid}`;
const RETRY_INTERVAL_MS = 30000;

// ── Publish to EventBridge ────────────────────────────────────────────────────
async function publishOrderCompleted(order) {
  if (!ebClient || !process.env.EVENTBRIDGE_BUS) {
    logger.debug({ message: 'EventBridge skipped (local mode)', orderId: order.orderId });
    return;
  }

  try {
    const { PutEventsCommand } = require('@aws-sdk/client-eventbridge');
    await ebClient.send(new PutEventsCommand({
      Entries: [{
        Source: 'orderflow.api',
        DetailType: 'OrderCompleted',
        Detail: JSON.stringify({
          orderId: order.orderId,
          userId: order.userId,
          userEmail: order.userEmail,
          totalAmount: order.totalAmount,
          completedAt: new Date().toISOString(),
        }),
        EventBusName: process.env.EVENTBRIDGE_BUS,
      }],
    }));
    logger.info({ message: 'OrderCompleted event published to EventBridge', orderId: order.orderId });
  } catch (err) {
    logger.error({ message: 'EventBridge publish failed', orderId: order.orderId, error: err.message });
  }
}

// ── Process Outbound Message ──────────────────────────────────────────────────
async function processMessage({ id, message }) {
  logger.info({ message: 'Processing outbound message', streamId: id, orderId: message.orderId });

  try {
    // Final status update
    await updateOrderStatus(message.orderId, message.nextStatus || 'COMPLETED');

    // Simulate sending notification / calling downstream service
    logger.info({
      message: 'Order notification sent',
      orderId: message.orderId,
      userEmail: message.userEmail,
      totalAmount: message.totalAmount,
    });

    // Publish to EventBridge (triggers notification-sender Lambda on AWS)
    await publishOrderCompleted(message);

    // Acknowledge the outbound message
    await acknowledgeMessage(STREAMS.OUTBOUND, GROUPS.OUTBOUND, id);

  } catch (err) {
    logger.error({ message: 'Outbound processing failed', streamId: id, orderId: message.orderId, error: err.message });
    await acknowledgeMessage(STREAMS.OUTBOUND, GROUPS.OUTBOUND, id);
  }
}

// ── Main Loop ─────────────────────────────────────────────────────────────────
async function run() {
  logger.info({ message: 'Outbound worker starting', consumer: CONSUMER_NAME });

  await connectDb();
  await connectRedis();

  logger.info({ message: 'Outbound worker ready, listening on stream', stream: STREAMS.OUTBOUND });

  let lastRetryAt = 0;

  while (true) {
    try {
      const messages = await readFromStream(STREAMS.OUTBOUND, GROUPS.OUTBOUND, CONSUMER_NAME, {
        count: 10,
        blockMs: 2000,
      });

      for (const msg of messages) {
        await processMessage(msg);
      }

      // Retry stuck pending messages
      const now = Date.now();
      if (now - lastRetryAt > RETRY_INTERVAL_MS) {
        const stuck = await retryPendingMessages(STREAMS.OUTBOUND, GROUPS.OUTBOUND, CONSUMER_NAME, 60000);
        if (stuck.length > 0) {
          logger.warn({ message: 'Reclaiming stuck outbound messages', count: stuck.length });
          for (const msg of stuck) await processMessage(msg);
        }
        lastRetryAt = now;
      }

    } catch (err) {
      logger.error({ message: 'Outbound worker loop error', error: err.message });
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

module.exports = { run };
