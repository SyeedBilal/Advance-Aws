const winston = require('winston');
const AWS = require('aws-sdk');
const logger = require('../middleware/logger');

// ── Winston Logger Configuration ──────────────────────────────────────────────
const transports = [];

// 1. Console transport (always enabled)
transports.push(
  new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      winston.format.errors({ stack: true }),
      winston.format.colorize(),
      winston.format.printf(({ level, message, timestamp, service, ...meta }) => {
        const metaStr = Object.keys(meta).length ? JSON.stringify(meta) : '';
        return `${timestamp} [${level.toUpperCase()}] ${service} - ${message} ${metaStr}`;
      })
    ),
  })
);

// 2. File transport (local backup)
if (process.env.NODE_ENV !== 'production') {
  transports.push(
    new winston.transports.File({
      filename: 'logs/error.log',
      level: 'error',
      format: winston.format.json(),
      maxsize: 5242880, // 5MB
      maxFiles: 5,
    })
  );

  transports.push(
    new winston.transports.File({
      filename: 'logs/combined.log',
      format: winston.format.json(),
      maxsize: 5242880,
      maxFiles: 10,
    })
  );
}

// 3. CloudWatch transport (production only)
if (process.env.NODE_ENV === 'production') {
  const WinstonCloudWatch = require('winston-cloudwatch');

  transports.push(
    new WinstonCloudWatch({
      logGroupName: process.env.CLOUDWATCH_LOG_GROUP || '/aws/orderflow/api',
      logStreamName: `${process.env.NODE_ENV}-${process.pid}-${Date.now()}`,
      awsRegion: process.env.AWS_REGION || 'us-east-1',
      awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID,
      awsSecretKey: process.env.AWS_SECRET_ACCESS_KEY,
      messageFormatter: (logEvent) => {
        const { level, message, meta } = logEvent;
        return JSON.stringify({
          timestamp: new Date().toISOString(),
          level,
          message,
          ...meta,
        });
      },
      // Upload logs in batches every 5 seconds
      flushInterval: 5000,
      // Retry settings
      retryableDelay: 100,
      maxRetries: 3,
    })
  );
}

// ── Create Logger Instance ────────────────────────────────────────────────────
const loggerInstance = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.json(),
  defaultMeta: {
    service: 'orderflow-api',
    environment: process.env.NODE_ENV || 'development',
    region: process.env.AWS_REGION || 'us-east-1',
    pid: process.pid,
  },
  transports,
  exceptionHandlers: [
    new winston.transports.File({ filename: 'logs/exceptions.log' }),
  ],
  rejectionHandlers: [
    new winston.transports.File({ filename: 'logs/rejections.log' }),
  ],
});

// ── HTTP Logging (for Morgan integration) ────────────────────────────────────
loggerInstance.http = (message) => {
  loggerInstance.log('http', message);
};

// ── Structured Logging Methods ────────────────────────────────────────────────

// API Request logging
loggerInstance.logRequest = (req, res, duration) => {
  loggerInstance.info({
    message: 'HTTP Request',
    method: req.method,
    url: req.url,
    statusCode: res.statusCode,
    duration: `${duration}ms`,
    clientIp: req.ip,
    userAgent: req.get('user-agent'),
  });
};

// Database operation logging
loggerInstance.logDatabase = (operation, query, duration, rowCount, error = null) => {
  const level = error ? 'error' : duration > 1000 ? 'warn' : 'debug';
  
  loggerInstance.log(level, {
    message: `Database ${operation}`,
    operation,
    query: query.substring(0, 100),
    duration: `${duration}ms`,
    rowCount,
    ...(error && { error: error.message }),
  });
};

// Redis operation logging
loggerInstance.logRedis = (operation, stream, messageId, duration, error = null) => {
  const level = error ? 'error' : 'debug';
  
  loggerInstance.log(level, {
    message: `Redis ${operation}`,
    operation,
    stream,
    messageId,
    duration: `${duration}ms`,
    ...(error && { error: error.message }),
  });
};

// Order processing logging
loggerInstance.logOrder = (action, orderId, details = {}) => {
  loggerInstance.info({
    message: `Order ${action}`,
    action,
    orderId,
    ...details,
  });
};

// Worker processing logging
loggerInstance.logWorker = (workerType, action, details = {}) => {
  loggerInstance.info({
    message: `${workerType} Worker ${action}`,
    workerType,
    action,
    ...details,
  });
};

// AWS API call logging
loggerInstance.logAWS = (service, action, duration, error = null) => {
  const level = error ? 'error' : 'debug';
  
  loggerInstance.log(level, {
    message: `AWS ${service} ${action}`,
    service,
    action,
    duration: `${duration}ms`,
    ...(error && { error: error.message }),
  });
};

// Performance metrics logging
loggerInstance.logMetric = (metric, value, unit = '') => {
  loggerInstance.debug({
    message: 'Performance Metric',
    metric,
    value,
    unit,
  });
};

module.exports = loggerInstance;
