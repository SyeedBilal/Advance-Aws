// Worker runner — reads WORKER_TYPE env var to start the right worker
// Used by Dockerfile.worker and PM2

require('dotenv').config();
const logger = require('../middleware/logger');

const workerType = process.env.WORKER_TYPE;

if (!workerType) {
  logger.error({ message: 'WORKER_TYPE env var not set. Use "inbound" or "outbound".' });
  process.exit(1);
}

logger.info({ message: `Starting ${workerType} worker` });

const worker =
  workerType === 'inbound'
    ? require('./inboundWorker')
    : workerType === 'outbound'
    ? require('./outboundWorker')
    : null;

if (!worker) {
  logger.error({ message: `Unknown WORKER_TYPE: ${workerType}` });
  process.exit(1);
}

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info({ message: `${workerType} worker received SIGTERM, shutting down gracefully` });
  process.exit(0);
});

process.on('SIGINT', () => {
  logger.info({ message: `${workerType} worker received SIGINT` });
  process.exit(0);
});

worker.run().catch((err) => {
  logger.error({ message: 'Worker crashed', error: err.message, stack: err.stack });
  process.exit(1);
});
