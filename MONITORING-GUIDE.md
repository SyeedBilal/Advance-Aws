# Complete Monitoring & Logging Guide for OrderFlow Application

---

## **1. ARCHITECTURE OVERVIEW**

```
┌─────────────────────────────────────────────────────────────────┐
│                          OrderFlow App                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐     │
│  │   EC2 (API)  │    │ Redis Worker │    │ PostgreSQL   │     │
│  │  Port 4000   │    │  (Inbound)   │    │   Database   │     │
│  │              │    │  (Outbound)  │    │              │     │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘     │
│         │                   │                    │             │
│         └─────────────────────────────────────────┘             │
│                    │                                            │
│                    ▼                                            │
│         ┌─────────────────────┐                                │
│         │   EventBridge Bus   │  (Order events)                │
│         └──────────┬──────────┘                                │
│                    │                                            │
│         ┌──────────▼──────────┐                                │
│         │  Lambda Functions   │                                │
│         │ - Notify           │                                │
│         │ - Timeout Checker  │                                │
│         │ - Report Generator │                                │
│         └─────────────────────┘                                │
│                    │                                            │
│                    ▼                                            │
│         ┌─────────────────────┐                                │
│         │    CloudWatch       │                                │
│         │ - Logs              │                                │
│         │ - Metrics           │                                │
│         │ - Alarms            │                                │
│         │ - Dashboard         │                                │
│         └─────────────────────┘                                │
└─────────────────────────────────────────────────────────────────┘
```

---

## **2. CLOUDWATCH LOG FLOW**

### **2.1 How Logs Get to CloudWatch**

```
EC2 Instance (Ubuntu)
│
├─ API Process (PM2)
│  ├─ Express Request Logs (morgan)
│  ├─ Winston Logger
│  ├─ Database Query Logs
│  └─ Error Logs
│     │
│     ▼ (CloudWatch Agent sends)
│  /aws/orderflow/api
│
├─ Inbound Worker (PM2)
│  ├─ Redis Stream Consume
│  ├─ Order Processing
│  ├─ Database Updates
│  └─ Errors
│     │
│     ▼ (CloudWatch Agent sends)
│  /aws/orderflow/inbound-worker
│
└─ Outbound Worker (PM2)
   ├─ Redis Stream Consume
   ├─ Order Delivery
   ├─ Notification Send
   └─ Errors
      │
      ▼ (CloudWatch Agent sends)
   /aws/orderflow/outbound-worker

RDS PostgreSQL
│
└─ Error Logs, Slow Queries
   │
   ▼ (Native RDS integration)
   /aws/rds/instance/orderflow/error
   /aws/rds/instance/orderflow/slowquery

ElastiCache Redis
│
└─ Replication Logs
   │
   ▼ (Native ElastiCache integration)
   /aws/elasticache/orderflow/engine-log

Lambda Functions
│
├─ Notify Function
├─ Timeout Checker
└─ Report Generator
   │
   ▼ (Automatic)
   /aws/lambda/orderflow-notify
   /aws/lambda/orderflow-timeout-checker
   /aws/lambda/orderflow-daily-report
```

---

## **3. LOGGING IMPLEMENTATION**

### **3.1 Winston Logger Configuration (backend/src/middleware/logger.js)**

```javascript
const winston = require('winston');
const { CloudWatchTransport } = require('winston-cloudwatch');
const AWS = require('aws-sdk');

// Initialize CloudWatch transport
let transports = [
  // Console (for local development)
  new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.colorize(),
      winston.format.printf(({ level, message, timestamp, ...meta }) => {
        return `${timestamp} [${level}] ${message} ${
          Object.keys(meta).length ? JSON.stringify(meta) : ''
        }`;
      })
    ),
  }),
  
  // File (for local backup)
  new winston.transports.File({
    filename: 'logs/error.log',
    level: 'error',
    format: winston.format.json(),
  }),
  new winston.transports.File({
    filename: 'logs/combined.log',
    format: winston.format.json(),
  }),
];

// CloudWatch Transport (only in production)
if (process.env.NODE_ENV === 'production') {
  transports.push(
    new CloudWatchTransport({
      logGroupName: process.env.CLOUDWATCH_LOG_GROUP || '/aws/orderflow/api',
      logStreamName: `${process.env.NODE_ENV}-${process.pid}`,
      awsRegion: process.env.AWS_REGION || 'us-east-1',
      messageFormatter: ({ level, message, meta }) => {
        return `[${level}] ${message} ${JSON.stringify(meta)}`;
      },
      awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID,
      awsSecretKey: process.env.AWS_SECRET_ACCESS_KEY,
    })
  );
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.json(),
  defaultMeta: {
    service: 'orderflow-api',
    environment: process.env.NODE_ENV,
    pid: process.pid,
  },
  transports,
});

// Express morgan integration
const morganFormat = ':method :url :status :res[content-length] - :response-time ms';
logger.http = (msg) => logger.log('http', msg);

module.exports = logger;
```

**Install dependency:**
```bash
npm install winston winston-cloudwatch
```

### **3.2 Database Logging (backend/src/services/dbService.js)**

```javascript
const { Pool } = require('pg');
const logger = require('../middleware/logger');

let pool;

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

  await pool.query('SELECT 1');
  logger.info('PostgreSQL verified');
  return pool;
}

// Wrap all queries with logging
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;

    // Log slow queries (> 1000ms)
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
    logger.error({
      message: 'Database query failed',
      error: err.message,
      query: text.substring(0, 100),
      params: JSON.stringify(params).substring(0, 200),
    });
    throw err;
  }
}

module.exports = { connectDb, query };
```

### **3.3 Redis Logging (backend/src/services/redisService.js)**

```javascript
const { createClient } = require('redis');
const logger = require('../middleware/logger');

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

  return client;
}

// Wrap stream operations with logging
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

module.exports = { connectRedis, publishToStream };
```

### **3.4 Worker Logging (backend/src/workers/inboundWorker.js)**

```javascript
const logger = require('../middleware/logger');

async function processOrder(message) {
  const orderId = message.orderId;
  const startTime = Date.now();

  logger.info({
    message: 'Processing order started',
    orderId,
    source: 'inbound-worker',
  });

  try {
    // Simulate processing
    await new Promise(resolve => setTimeout(resolve, 500));

    const processingTime = Date.now() - startTime;

    logger.info({
      message: 'Order processed successfully',
      orderId,
      processingTime,
      status: 'COMPLETED',
    });

    return { success: true, orderId, processingTime };
  } catch (err) {
    const processingTime = Date.now() - startTime;

    logger.error({
      message: 'Order processing failed',
      orderId,
      error: err.message,
      stack: err.stack,
      processingTime,
    });

    throw err;
  }
}

module.exports = { processOrder };
```

---

## **4. CLOUDWATCH MONITORING**

### **4.1 RDS PostgreSQL Monitoring**

**Monitor in CloudWatch Console:**

1. **Go to RDS Dashboard:**
   - Select your database instance
   - Click **Monitoring** tab
   - See metrics:
     - CPU Utilization
     - Database Connections
     - Read/Write IOPS
     - Storage Space
     - Query Performance

2. **CloudWatch Metrics for RDS:**
   - Path: **CloudWatch → Metrics → RDS**
   - Key metrics:
     ```
     AWS/RDS
     ├─ CPUUtilization (should be < 80%)
     ├─ DatabaseConnections (track connections)
     ├─ ReadLatency (ms)
     ├─ WriteLatency (ms)
     ├─ QueryPerformanceInsights (if enabled)
     └─ StorageSpace (GB)
     ```

3. **Enable Slow Query Log:**
   - RDS Dashboard → Modify DB Instance
   - Parameter Group → Create custom
   - Set `slow_query_log = 1`
   - Set `long_query_time = 1` (seconds)
   - Apply immediately

4. **View RDS Logs in CloudWatch:**
   ```
   CloudWatch → Logs → Log Groups
   ├─ /aws/rds/instance/orderflow/error
   ├─ /aws/rds/instance/orderflow/slowquery
   └─ /aws/rds/instance/orderflow/postgresql
   ```

### **4.2 ElastiCache Redis Monitoring**

**Monitor in CloudWatch Console:**

1. **Go to ElastiCache Dashboard:**
   - Select your cluster
   - Click **Metrics** tab
   - See metrics:
     - CPU Utilization
     - Memory Usage
     - Network Bytes In/Out
     - Evictions
     - Replication Lag

2. **CloudWatch Metrics for Redis:**
   - Path: **CloudWatch → Metrics → ElastiCache**
   - Key metrics:
     ```
     AWS/ElastiCache
     ├─ CPUUtilization (%)
     ├─ EngineCPUUtilization (%)
     ├─ NetworkBytesIn (bytes)
     ├─ NetworkBytesOut (bytes)
     ├─ DatabaseMemoryUsagePercentage (should be < 80%)
     ├─ Evictions (should be 0 for normal operation)
     ├─ ReplicationLag (ms)
     └─ CurrItems (number of items in cache)
     ```

3. **Enable Engine Logs:**
   - ElastiCache Dashboard → Select cluster → Modify
   - Enable "Log Delivery"
   - Choose CloudWatch Logs destination
   - Log types: Slow-log, Engine-log

4. **View Redis Logs:**
   ```
   CloudWatch → Logs → Log Groups
   ├─ /aws/elasticache/orderflow/slowlog
   └─ /aws/elasticache/orderflow/engine-log
   ```

### **4.3 EC2 Custom Logging**

**Install CloudWatch Agent on EC2:**

```bash
# SSH into EC2
ssh -i orderflow-deploy.pem ubuntu@<elastic-ip>

# Download CloudWatch Agent
wget https://s3.amazonaws.com/amazoncloudwatch-agent/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb

# Install
sudo dpkg -i -E ./amazon-cloudwatch-agent.deb

# Create config file
sudo nano /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json
```

**Paste this config:**
```json
{
  "metrics": {
    "namespace": "OrderFlow",
    "metrics_collected": {
      "cpu": {
        "measurement": [
          {
            "name": "cpu_usage_idle",
            "rename": "CPU_USAGE_IDLE",
            "unit": "Percent"
          },
          {
            "name": "cpu_usage_iowait",
            "rename": "CPU_USAGE_IOWAIT",
            "unit": "Percent"
          },
          "cpu_time_guest"
        ],
        "metrics_collection_interval": 60,
        "resources": ["*"],
        "totalcpu": false
      },
      "disk": {
        "measurement": [
          {
            "name": "used_percent",
            "rename": "DISK_USED_PERCENT",
            "unit": "Percent"
          },
          {
            "name": "inodes_free",
            "rename": "DISK_INODES_FREE",
            "unit": "Count"
          }
        ],
        "metrics_collection_interval": 60,
        "resources": ["/"],
        "ignore_file_system_types": ["sysfs", "devtmpfs", "tmpfs"]
      },
      "mem": {
        "measurement": [
          {
            "name": "mem_used_percent",
            "rename": "MEM_USED_PERCENT",
            "unit": "Percent"
          }
        ],
        "metrics_collection_interval": 60
      },
      "netstat": {
        "measurement": [
          {
            "name": "tcp_established",
            "rename": "TCP_ESTABLISHED",
            "unit": "Count"
          },
          {
            "name": "tcp_time_wait",
            "rename": "TCP_TIME_WAIT",
            "unit": "Count"
          }
        ],
        "metrics_collection_interval": 60
      }
    }
  },
  "logs": {
    "logs_collected": {
      "files": {
        "collect_list": [
          {
            "file_path": "/home/ubuntu/apps/orderflow/logs/combined.log",
            "log_group_name": "/aws/orderflow/api",
            "log_stream_name": "{instance_id}",
            "retention_in_days": 7
          },
          {
            "file_path": "/home/ubuntu/.pm2/logs/*.log",
            "log_group_name": "/aws/orderflow/workers",
            "log_stream_name": "{instance_id}",
            "retention_in_days": 7
          },
          {
            "file_path": "/var/log/syslog",
            "log_group_name": "/aws/ec2/system",
            "log_stream_name": "{instance_id}",
            "retention_in_days": 3
          }
        ]
      }
    }
  }
}
```

**Start CloudWatch Agent:**
```bash
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -a fetch-config \
  -m ec2 \
  -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json

# Verify it's running
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -m ec2 \
  -a query
```

---

## **5. LAMBDA & EVENTBRIDGE FLOW**

### **5.1 How Lambda Gets Triggered**

```
EC2 API
│
└─ POST /api/orders
   │
   └─ app.js → ordersService.js
      │
      └─ Publish to EventBridge
         │
         event = {
           "source": "order.service",
           "detail-type": "Order Created",
           "detail": {
             "orderId": "123",
             "userId": "user1",
             "totalAmount": 100,
             "status": "PENDING"
           }
         }
         │
         ▼ (EventBridge Rule: orderflow-order-created)
         │
         ├─ Target: Lambda → orderflow-notify
         │  └─ Sends email notification
         │
         ├─ Target: SNS → email subscribers
         │  └─ Sends alert
         │
         └─ Target: SQS Queue
            └─ For processing
```

### **5.2 Integration Code (backend/src/routes/orders.js)**

```javascript
const express = require('express');
const AWS = require('aws-sdk');
const logger = require('../middleware/logger');

const eventBridge = new AWS.EventBridge({
  region: process.env.AWS_REGION || 'us-east-1',
});

const router = express.Router();

// POST /api/orders
router.post('/', async (req, res) => {
  try {
    const { userId, userEmail, items, totalAmount } = req.body;
    const orderId = `ORD-${Date.now()}`;

    logger.info({
      message: 'Order creation initiated',
      orderId,
      userId,
      totalAmount,
    });

    // Save to database (your existing code)
    // ... db.query(INSERT order) ...

    // 🔑 PUBLISH EVENT TO EVENTBRIDGE
    const event = {
      source: 'order.service',
      'detail-type': 'Order Created',
      detail: {
        orderId,
        userId,
        userEmail,
        items,
        totalAmount,
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      },
    };

    const params = {
      Entries: [
        {
          Source: event.source,
          DetailType: event['detail-type'],
          Detail: JSON.stringify(event.detail),
          EventBusName: process.env.EVENTBRIDGE_BUS || 'default',
        },
      ],
    };

    const eventBridgeResponse = await eventBridge.putEvents(params).promise();

    logger.info({
      message: 'Event published to EventBridge',
      orderId,
      eventId: eventBridgeResponse.Entries[0].EventId,
    });

    res.json({
      success: true,
      orderId,
      message: 'Order created and queued for processing',
    });
  } catch (err) {
    logger.error({
      message: 'Order creation failed',
      error: err.message,
    });

    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
```

### **5.3 Lambda Function (orderflow-notify)**

```javascript
const AWS = require('aws-sdk');
const ses = new AWS.SES({ region: 'us-east-1' });

console.log = function(msg) {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'info',
    message: msg,
    function: 'orderflow-notify',
  }));
};

exports.handler = async (event) => {
  console.log('Received event:', JSON.stringify(event));

  try {
    const { orderId, userEmail, userId, totalAmount } = event.detail;

    // 🔑 LAMBDA PROCESSES THE EVENT
    const params = {
      Source: 'noreply@orderflow.com',
      Destination: {
        ToAddresses: [userEmail],
      },
      Message: {
        Subject: {
          Data: `✓ Order ${orderId} Confirmed!`,
        },
        Body: {
          Text: {
            Data: `
Dear ${userId},

Your order ${orderId} has been confirmed!

Order Details:
- Order ID: ${orderId}
- Amount: $${totalAmount}
- Status: PENDING

We'll notify you once it's processed.

Best regards,
OrderFlow Team
            `,
          },
        },
      },
    };

    // 🔑 SEND EMAIL
    const result = await ses.sendEmail(params).promise();

    console.log('Email sent successfully:', result.MessageId);

    return {
      statusCode: 200,
      body: JSON.stringify({
        message: 'Notification sent',
        messageId: result.MessageId,
        orderId,
      }),
    };
  } catch (error) {
    console.error('Failed to send notification:', error);

    // Log to CloudWatch (automatic)
    throw error;
  }
};
```

---

## **6. MONITORING DASHBOARD SETUP**

### **Create Custom Dashboard**

1. **CloudWatch Dashboard → Create Dashboard**
   - Name: `OrderFlow-Full-Stack`

2. **Add Widgets:**

**Widget 1: API Health**
```
Metric: AWS/ApplicationELB → TargetResponseTime
Period: 1 minute
Stat: Average
```

**Widget 2: Database Connections**
```
Metric: AWS/RDS → DatabaseConnections
Period: 5 minutes
Stat: Average
```

**Widget 3: Redis Memory**
```
Metric: AWS/ElastiCache → DatabaseMemoryUsagePercentage
Period: 1 minute
Stat: Average
```

**Widget 4: Lambda Invocations**
```
Metric: AWS/Lambda → Invocations
Period: 1 minute
Stat: Sum
```

**Widget 5: EC2 CPU**
```
Metric: AWS/EC2 → CPUUtilization
Period: 1 minute
Stat: Average
```

**Widget 6: Log Insights (Errors)**
```
Query:
fields @timestamp, @message, @logStream
| filter @message like /ERROR/
| stats count() by @logStream
```

---

## **7. ALARMS SETUP**

### **Critical Alarms to Create**

| Alarm Name | Metric | Threshold | Action |
|-----------|--------|-----------|--------|
| API Latency High | Response Time | > 2000ms | Email |
| DB CPU Critical | CPU | > 80% | PagerDuty |
| Redis OOM | Memory | > 90% | Scale Up Alert |
| Lambda Errors | Error Count | > 5/min | Email + Slack |
| EC2 Disk Full | Disk | > 85% | Email |

**Example: Create High API Latency Alarm**
```
CloudWatch → Alarms → Create Alarm
├─ Metric: ApplicationELB → TargetResponseTime
├─ Statistic: Average
├─ Period: 5 minutes
├─ Threshold: 2000 milliseconds
├─ Alarm Action: SNS Topic → send-alerts@company.com
└─ OK Action: SNS Topic
```

---

## **8. LOG QUERIES IN CLOUDWATCH LOGS INSIGHTS**

### **Common Queries**

**Find all errors:**
```
fields @timestamp, @message, @logStream, level
| filter level = "ERROR" or level = "error"
| stats count() by @logStream
```

**Slow database queries:**
```
fields @timestamp, duration, query
| filter duration > 1000
| stats avg(duration), max(duration), count() by query
```

**Order processing latency:**
```
fields @timestamp, processingTime, orderId
| filter message like /processing/
| stats avg(processingTime), max(processingTime), pct(processingTime, 99)
```

**Redis connection issues:**
```
fields @timestamp, @message, error
| filter @message like /Redis/
| stats count() by error
```

**Lambda execution time:**
```
fields @duration, @maxMemoryUsed
| stats avg(@duration), max(@duration), pct(@duration, 99)
```

---

## **9. QUICK REFERENCE COMMANDS**

### **On EC2:**
```bash
# Check PM2 logs (real-time)
pm2 logs orderflow-api --lines 50

# Monitor processes
pm2 monit

# View CloudWatch Agent status
sudo systemctl status amazon-cloudwatch-agent

# View CloudWatch Agent logs
sudo tail -f /opt/aws/amazon-cloudwatch-agent/logs/amazon-cloudwatch-agent.log

# Check local logs
tail -f /home/ubuntu/apps/orderflow/logs/combined.log
```

### **In AWS Console:**
```
CloudWatch → Logs → Log Groups
├─ /aws/orderflow/api → Search logs
├─ /aws/orderflow/inbound-worker
├─ /aws/orderflow/outbound-worker
├─ /aws/rds/instance/orderflow/error
├─ /aws/elasticache/orderflow/engine-log
└─ /aws/lambda/* → Function logs
```

---

## **10. COMPLETE FLOW DIAGRAM**

```
User Request → EC2 API (4000)
                   ↓
              OrderService
                   ↓
            Save to RDS DB
                   ↓
        Publish to Redis Stream
                   ↓
        Publish Event to EventBridge
           ╱         │         ╲
          ╱          │          ╲
    Lambda1      Lambda2      Lambda3
    (Notify)    (Timeout)   (Report)
         ↓          ↓           ↓
    Send Email   Check Status  Generate Report
         ↓          ↓           ↓
      SES        RDS Query    S3 Store
                                │
                                ↓
         All logs go to CloudWatch
                   ↓
            Metrics + Alarms
                   ↓
            Dashboard & Monitoring
```

---

## **11. TROUBLESHOOTING COMMON ISSUES**

| Issue | Cause | Solution |
|-------|-------|----------|
| Logs not appearing in CloudWatch | CloudWatch Agent not running | `sudo systemctl start amazon-cloudwatch-agent` |
| Lambda not receiving events | EventBridge rule misconfigured | Check EventBridge → Rules → Pattern matching |
| RDS connection pool exhausted | Too many idle connections | Increase `idleTimeoutMillis` in app.js |
| Redis evictions increasing | Memory full | Increase ElastiCache node size |
| High DB query latency | Missing indexes | Add indexes on frequently queried columns |
| Lambda timeout | Function taking too long | Increase Lambda timeout setting |

