const { v4: uuidv4 } = require('uuid');
const { query, getOne, getMany } = require('./dbService');
const { publishToStream, STREAMS } = require('./redisService');
const logger = require('../middleware/logger');
const { EventBridgeClient, PutEventsCommand } = require('@aws-sdk/client-eventbridge');

const eventBridge = new EventBridgeClient({ region: process.env.AWS_REGION || 'us-east-1' });

// ── Create Order ──────────────────────────────────────────────────────────────
async function createOrder({ userId, userEmail, items }) {
  const totalAmount = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

  // 1. Insert into DB with PENDING status
  const order = await getOne(
    `INSERT INTO orders (id, user_id, user_email, items, total_amount, status)
     VALUES ($1, $2, $3, $4, $5, 'PENDING')
     RETURNING *`,
    [uuidv4(), userId, userEmail, JSON.stringify(items), totalAmount]
  );

  logger.info({ message: 'Order created', orderId: order.id, userId, totalAmount });

  // 2. Push to Redis INBOUND stream for processing
  await publishToStream(STREAMS.INBOUND, {
    orderId: order.id,
    userId: order.user_id,
    userEmail: order.user_email,
    items: JSON.stringify(order.items),
    totalAmount: String(order.total_amount),
    timestamp: new Date().toISOString(),
  });

  logger.info({ message: 'Order pushed to inbound stream', orderId: order.id });

  // 3. Publish to EventBridge
  try {
    const params = {
      Entries: [
        {
          Source: 'order.service',
          DetailType: 'Order Created',
          Detail: JSON.stringify({
            orderId: order.id,
            userId: order.user_id,
            userEmail: order.user_email,
            items: order.items,
            totalAmount: order.total_amount,
            status: 'PENDING',
            timestamp: new Date().toISOString(),
          }),
          EventBusName: process.env.EVENTBRIDGE_BUS || 'default',
        },
      ],
    };

    const command = new PutEventsCommand(params);
    const eventBridgeResponse = await eventBridge.send(command);

    logger.info({
      message: 'Event published to EventBridge',
      orderId: order.id,
      eventId: eventBridgeResponse.Entries[0]?.EventId,
    });
  } catch (err) {
    logger.error({
      message: 'Failed to publish to EventBridge',
      orderId: order.id,
      error: err.message,
    });
    // We don't throw here to avoid failing the order creation if only notifications fail
  }

  return order;
}

// ── Get All Orders ────────────────────────────────────────────────────────────
async function getAllOrders({ limit = 50, offset = 0, status } = {}) {
  let sql = `SELECT * FROM orders`;
  const params = [];

  if (status) {
    params.push(status);
    sql += ` WHERE status = $${params.length}`;
  }

  sql += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  params.push(limit, offset);

  return getMany(sql, params);
}

// ── Get Order by ID ───────────────────────────────────────────────────────────
async function getOrderById(id) {
  return getOne('SELECT * FROM orders WHERE id = $1', [id]);
}

// ── Update Order Status ───────────────────────────────────────────────────────
async function updateOrderStatus(id, status, extra = {}) {
  const fields = {
    PROCESSING: `status = $2, updated_at = NOW()`,
    COMPLETED: `status = $2, updated_at = NOW(), processed_at = NOW()`,
    FAILED: `status = $2, updated_at = NOW(), error_msg = $3`,
    TIMED_OUT: `status = $2, updated_at = NOW()`,
  };

  const sql = `UPDATE orders SET ${fields[status] || 'status = $2, updated_at = NOW()'}
               WHERE id = $1 RETURNING *`;

  const params = extra.errorMsg
    ? [id, status, extra.errorMsg]
    : [id, status];

  const order = await getOne(sql, params);
  logger.info({ message: 'Order status updated', orderId: id, status });
  return order;
}

// ── Get Timed-Out Orders (for Lambda) ────────────────────────────────────────
async function getTimedOutOrders(timeoutMinutes = 15) {
  return getMany(
    `SELECT * FROM orders
     WHERE status = 'PROCESSING'
     AND created_at < NOW() - INTERVAL '${timeoutMinutes} minutes'`,
    []
  );
}

module.exports = {
  createOrder,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  getTimedOutOrders,
};
