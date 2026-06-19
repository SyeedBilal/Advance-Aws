/**
 * Lambda: order-timeout-checker
 *
 * Trigger: EventBridge scheduled rule — rate(5 minutes)
 *
 * What it does:
 *   1. Connects to RDS PostgreSQL via DATABASE_URL (from SSM / env)
 *   2. Finds orders in PROCESSING status older than TIMEOUT_MINUTES
 *   3. Marks them TIMED_OUT
 *   4. Publishes a CloudWatch custom metric for each batch
 *
 * Practice points:
 *   - Lambda connecting to RDS in VPC (needs VPC config + security group)
 *   - Reading secrets from env (injected from SSM Parameter Store)
 *   - Publishing custom CloudWatch metrics
 *   - EventBridge scheduled trigger
 */

const { Pool } = require('pg');

// Connection pool — reused across warm invocations
let pool;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2, // Lambda: keep pool small
      idleTimeoutMillis: 60000,
      connectionTimeoutMillis: 5000,
    });
  }
  return pool;
}

// ── Publish custom CloudWatch metric ──────────────────────────────────────────
async function publishMetric(timedOutCount) {
  // Use AWS SDK v3 (built into Lambda runtime)
  const { CloudWatchClient, PutMetricDataCommand } = await import(
    '@aws-sdk/client-cloudwatch'
  );

  const cw = new CloudWatchClient({ region: process.env.AWS_REGION || 'us-east-1' });

  await cw.send(new PutMetricDataCommand({
    Namespace: 'OrderFlow',
    MetricData: [{
      MetricName: 'TimedOutOrders',
      Value: timedOutCount,
      Unit: 'Count',
      Dimensions: [{ Name: 'Environment', Value: process.env.ENVIRONMENT || 'production' }],
    }],
  }));

  console.log(JSON.stringify({ message: 'CloudWatch metric published', timedOutCount }));
}

// ── Handler ───────────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  const TIMEOUT_MINUTES = parseInt(process.env.TIMEOUT_MINUTES || '15');

  console.log(JSON.stringify({
    message: 'order-timeout-checker started',
    timeoutMinutes: TIMEOUT_MINUTES,
    event,
  }));

  const db = getPool();

  try {
    // Find and update timed-out orders in a single atomic query
    const result = await db.query(`
      UPDATE orders
      SET
        status     = 'TIMED_OUT',
        updated_at = NOW(),
        error_msg  = 'Order timed out after ${TIMEOUT_MINUTES} minutes in PROCESSING state'
      WHERE
        status     = 'PROCESSING'
        AND created_at < NOW() - INTERVAL '${TIMEOUT_MINUTES} minutes'
      RETURNING id, user_id, created_at
    `);

    const timedOut = result.rows;

    console.log(JSON.stringify({
      message: `Marked ${timedOut.length} orders as TIMED_OUT`,
      orderIds: timedOut.map((o) => o.id),
    }));

    // Publish metric to CloudWatch (only on AWS — skip locally)
    if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
      await publishMetric(timedOut.length);
    }

    return {
      statusCode: 200,
      body: JSON.stringify({
        timedOutCount: timedOut.length,
        orderIds: timedOut.map((o) => o.id),
      }),
    };

  } catch (err) {
    console.error(JSON.stringify({ message: 'Handler error', error: err.message, stack: err.stack }));
    throw err; // Let Lambda retry / DLQ handle it
  }
};
