require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const logger = require('./middleware/logger');
const errorHandler = require('./middleware/errorHandler');
const healthRouter = require('./routes/health');
const ordersRouter = require('./routes/orders');
const { connectDb, runMigrations } = require('./services/dbService');
const { connectRedis } = require('./services/redisService');

const app = express();
const PORT = process.env.PORT || 4000;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({ origin: '*' }));
app.use(express.json());
app.use(morgan('combined', {
  stream: { write: (msg) => logger.http(msg.trim()) }
}));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/health', healthRouter);
app.use('/api/orders', ordersRouter);

// ── Error Handler ─────────────────────────────────────────────────────────────
app.use(errorHandler);

// ── Startup ───────────────────────────────────────────────────────────────────
async function start() {
  try {
    await connectDb();
    logger.info('PostgreSQL connected');

    await runMigrations();
    logger.info('Database migrations complete');

    await connectRedis();
    logger.info('Redis connected');

    app.listen(PORT, () => {
      logger.info({ message: 'OrderFlow API running', port: PORT, env: process.env.NODE_ENV });
    });
  } catch (err) {
    logger.error({ message: 'Startup failed', error: err.message });
    process.exit(1);
  }
}

start();

module.exports = app;
