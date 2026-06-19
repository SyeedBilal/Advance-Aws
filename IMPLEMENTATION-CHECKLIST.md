f# Implementation Checklist: Monitoring & Logging

## **Comparison: Actual Code vs Implementation Plan**

### **✅ FIXED - Logger (backend/src/middleware/logger.js)**

#### **Before:**
- ❌ No CloudWatch transport
- ❌ No file logging (error.log, combined.log)
- ❌ No exception/rejection handlers
- ❌ No specialized logging methods
- ❌ Minimal default metadata

#### **After:**
- ✅ Added CloudWatch transport (production only)
- ✅ Added file logging with rotation (5MB max, 5-10 files)
- ✅ Added exception and rejection handlers
- ✅ Added 6 specialized logging methods:
  - `logger.logRequest()` - API request tracking
  - `logger.logDatabase()` - DB operation logging
  - `logger.logRedis()` - Redis operation logging
  - `logger.logOrder()` - Order processing logging
  - `logger.logWorker()` - Worker operation logging
  - `logger.logAWS()` - AWS API call logging
  - `logger.logMetric()` - Performance metrics logging
- ✅ Enhanced default metadata with region and process ID

---

### **✅ FIXED - Database Service (backend/src/services/dbService.js)**

#### **Before:**
```javascript
async function connectDb() {
  pool = new Pool({...});
  await pool.query('SELECT 1');  // No logging
  return pool;
}

async function query(text, params) {
  const start = Date.now();
  const result = await pool.query(text, params);
  const duration = Date.now() - start;
  logger.debug({ message: 'DB query', duration, rowCount: result.rowCount });
  return result;
}
```

#### **After:**
```javascript
async function connectDb() {
  pool = new Pool({...});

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

  await pool.query('SELECT 1');
  logger.info('PostgreSQL verified');
  return pool;
}

async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;

    // Log slow queries (> 1000ms) ← NEW
    if (duration > 1000) {
      logger.warn({
        message: 'Slow database query',
        query: text.substring(0, 100),
        duration,
        rowCount: result.rowCount,
      });
    } else {
      logger.debug({
        message: 'Database query executed',
        duration,
        rowCount: result.rowCount,
      });
    }

    return result;
  } catch (err) {
    // Added error handling ← NEW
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
```

**Changes:**
- ✅ Added connection event listeners (connect, error)
- ✅ Added verification logging
- ✅ Enhanced query logging with slow query detection (> 1000ms)
- ✅ Added error handling and logging
- ✅ Added error details to logs

---

### **✅ FIXED - Redis Service (backend/src/services/redisService.js)**

#### **Before:**
```javascript
client.on('error', (err) => logger.error({ message: 'Redis error', error: err.message }));
client.on('reconnecting', () => logger.warn({ message: 'Redis reconnecting...' }));
client.on('ready', () => logger.info({ message: 'Redis ready' }));

// No memory stats collection

async function publishToStream(stream, fields) {
  const id = await client.xAdd(stream, '*', fields);
  logger.debug({ message: 'Published to stream', stream, id, fields });
  return id;
}
```

#### **After:**
```javascript
// Event listeners with enhanced details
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

// Get Redis info every 30 seconds ← NEW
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

async function publishToStream(stream, fields) {
  const start = Date.now();
  try {
    const id = await client.xAdd(stream, '*', fields);
    const duration = Date.now() - start;

    logger.debug({
      message: 'Message published to stream',
      stream,
      messageId: id,
      duration,
    });

    return id;
  } catch (err) {
    logger.error({
      message: 'Failed to publish to stream',
      error: err.message,
      stream,
    });
    throw err;
  }
}
```

**Changes:**
- ✅ Enhanced error logging with error codes
- ✅ Added `connect` event listener
- ✅ Added periodic memory stats collection (every 30 seconds)
- ✅ Added operation timing to publishToStream
- ✅ Added error handling to publishToStream

---

## **📋 Still TODO - Next Steps**

### **1. Worker Files Enhancement**
- [ ] Update `backend/src/workers/inboundWorker.js` with structured logging
- [ ] Update `backend/src/workers/outboundWorker.js` with structured logging
- [ ] Add worker-specific logging methods

### **2. Routes Enhancement**
- [ ] Update `backend/src/routes/orders.js` to:
  - Add EventBridge integration logging
  - Log order creation lifecycle
  - Track request timing

### **3. App.js Enhancement**
- [ ] Add startup logging with all connections
- [ ] Add error handling with logging
- [ ] Track server shutdown events

### **4. Package Dependencies**
- [ ] Install `winston-cloudwatch` for CloudWatch integration:
  ```bash
  npm install winston-cloudwatch --save
  ```

### **5. CloudWatch Setup (AWS Console)**
- [ ] Create Log Groups:
  - [ ] `/aws/orderflow/api`
  - [ ] `/aws/orderflow/inbound-worker`
  - [ ] `/aws/orderflow/outbound-worker`
  - [ ] `/aws/orderflow/lambda`
- [ ] Install CloudWatch Agent on EC2 (see EC2-DEPLOYMENT-GUIDE.md)
- [ ] Create Dashboard with metrics
- [ ] Create Alarms

### **6. Database Monitoring (RDS Console)**
- [ ] Enable slow query log
- [ ] Enable CloudWatch Logs export
- [ ] Set up log retention

### **7. Redis Monitoring (ElastiCache Console)**
- [ ] Enable Log Delivery to CloudWatch
- [ ] Enable slow-log
- [ ] Enable engine-log

---

## **Logging Methods Quick Reference**

### **API Request Logging**
```javascript
logger.logRequest(req, res, duration);
// Logs: method, url, statusCode, duration, clientIp, userAgent
```

### **Database Logging**
```javascript
logger.logDatabase('SELECT', query, duration, rowCount, error?);
// Logs: operation, query (first 100 chars), duration, rowCount, error (if any)
```

### **Redis Logging**
```javascript
logger.logRedis('XADD', stream, messageId, duration, error?);
// Logs: operation, stream, messageId, duration, error (if any)
```

### **Order Processing**
```javascript
logger.logOrder('created', 'ORD-1718000000', { userId, totalAmount });
// Logs: action, orderId, and custom details
```

### **Worker Processing**
```javascript
logger.logWorker('inbound', 'started', { orderId, processingTime });
// Logs: workerType, action, and custom details
```

### **AWS API Calls**
```javascript
logger.logAWS('EventBridge', 'putEvents', duration, error?);
// Logs: service, action, duration, error (if any)
```

### **Performance Metrics**
```javascript
logger.logMetric('orderProcessingTime', 250, 'milliseconds');
// Logs: metric name, value, unit
```

---

## **Environment Variables Required**

```env
# For CloudWatch logging (production only)
NODE_ENV=production
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
CLOUDWATCH_LOG_GROUP=/aws/orderflow/api

# For Database
DATABASE_URL=postgresql://...

# For Redis
REDIS_URL=redis://...

# For EventBridge
EVENTBRIDGE_BUS=orderflow-bus
```

---

## **Difference Summary**

| Component | Before | After | Impact |
|-----------|--------|-------|--------|
| **Logger** | Basic console | CloudWatch + File + Console | ✅ Production-ready monitoring |
| **DB Logging** | Basic debug | Enhanced with slow query detection | ✅ Performance insights |
| **Redis Logging** | Basic | Enhanced with memory stats | ✅ Resource tracking |
| **Error Handling** | Minimal | Comprehensive | ✅ Better debugging |
| **Structured Logging** | N/A | 7 specialized methods | ✅ Queryable logs |
| **File Rotation** | N/A | 5MB max, 5-10 files | ✅ Disk space managed |

---

## **Testing Your Implementation**

### **1. Test Logger with All Methods**
```javascript
// In app.js or test file
const logger = require('./src/middleware/logger');

logger.logRequest({ method: 'POST', url: '/api/orders', ip: '127.0.0.1', get: () => 'test' }, { statusCode: 201 }, 145);
logger.logDatabase('INSERT', 'INSERT INTO orders...', 234, 1);
logger.logRedis('XADD', 'orderflow:inbound', '123-0', 45);
logger.logOrder('created', 'ORD-1718000000', { userId: 'user1', totalAmount: 100 });
logger.logWorker('inbound', 'processing', { orderId: 'ORD-1718000000' });
logger.logAWS('EventBridge', 'putEvents', 350);
logger.logMetric('throughput', 1500, 'requests/min');
```

### **2. Verify Log Files Created**
```bash
ls -la logs/
# Should show: error.log, combined.log, exceptions.log, rejections.log
```

### **3. Monitor in Real-Time**
```bash
pm2 logs orderflow-api
tail -f logs/combined.log
```

---

