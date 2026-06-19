const { Pool } = require('pg');
const logger = require('../middleware/logger');

let pool;

// ── Connection ────────────────────────────────────────────────────────────────
// Just change DATABASE_URL to point to RDS — nothing else changes
async function connectDb() {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  });

  // Log connection events
  pool.on('connect', () => {
    logger.info({
      message: 'PostgreSQL connection established',
      pool_size: pool.totalCount,
      idle_count: pool.idleCount,
    });
  });

  pool.on('error', (err) => {
    logger.error({
      message: 'PostgreSQL pool error',
      error: err.message,
      code: err.code,
    });
  });

  await pool.query('SELECT 1'); // verify connection
  logger.info('PostgreSQL verified');
  return pool;
}

// ── Migrations ────────────────────────────────────────────────────────────────
async function runMigrations() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id      VARCHAR(100) NOT NULL,
      user_email   VARCHAR(255) NOT NULL,
      items        JSONB NOT NULL DEFAULT '[]',
      total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
      status       VARCHAR(50) NOT NULL DEFAULT 'PENDING',
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      processed_at TIMESTAMPTZ,
      error_msg    TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
  `);
  logger.info('Migrations applied');
}

// ── Query Helpers ─────────────────────────────────────────────────────────────
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;

    // Log slow queries (> 1000ms)
    if (duration > 1000) {
      if (logger.logDatabase) {
        logger.logDatabase('SELECT', text, duration, result.rowCount);
      } else {
        logger.warn({
          message: 'Slow database query',
          query: text.substring(0, 100),
          duration,
          rowCount: result.rowCount,
        });
      }
    } else {
      if (logger.logDatabase) {
        logger.logDatabase('SELECT', text, duration, result.rowCount);
      } else {
        logger.debug({
          message: 'Database query executed',
          duration,
          rowCount: result.rowCount,
        });
      }
    }

    return result;
  } catch (err) {
    const duration = Date.now() - start;
    logger.error({
      message: 'Database query failed',
      error: err.message,
      query: text.substring(0, 100),
      params: JSON.stringify(params).substring(0, 200),
      duration,
    });
    throw err;
  }
}

async function getOne(text, params) {
  const result = await query(text, params);
  return result.rows[0] || null;
}

async function getMany(text, params) {
  const result = await query(text, params);
  return result.rows;
}

module.exports = { connectDb, runMigrations, query, getOne, getMany };
