# Practical Integration Examples

## **EXAMPLE 1: How EC2 Logs Flow to CloudWatch**

### **The Journey of a Single API Request**

```
1. Client calls:
   POST http://ec2-instance:4000/api/orders
   {
     "userId": "user123",
     "userEmail": "user@example.com",
     "items": [...],
     "totalAmount": 100
   }

2. EC2 Instance receives request
   └─ app.js starts processing
      └─ Morgan middleware logs: "POST /api/orders 201"
         └─ Winston logger creates entry:
            {
              "timestamp": "2026-06-18T16:30:45.123Z",
              "level": "http",
              "message": "HTTP Request",
              "method": "POST",
              "url": "/api/orders",
              "statusCode": 201,
              "duration": "145ms"
            }
            │
            ├─ Console (visible in "pm2 logs")
            │
            └─ CloudWatch Agent (reads /home/ubuntu/apps/orderflow/logs/combined.log)
               │
               ├─ Every 60 seconds, sends batch to CloudWatch
               │
               └─ Appears in:
                  CloudWatch → Logs → /aws/orderflow/api
                  │
                  └─ Can search:
                     fields @timestamp, @message, statusCode
                     | filter statusCode >= 400

3. During request processing:
   └─ Database query executes
      └─ Duration: 234ms
      └─ Logger entry:
         {
           "timestamp": "2026-06-18T16:30:45.234Z",
           "level": "warn",        ← Because > 1000ms threshold
           "message": "Database SELECT",
           "duration": "234ms",
           "rowCount": 1
         }
         │
         └─ CloudWatch Logs Insights can calculate:
            stats avg(@duration), max(@duration), pct(@duration, 99)

4. EventBridge event published:
   └─ Lambda triggered automatically
      └─ Lambda code: console.log("Order processed")
      └─ Appears in:
         CloudWatch → Logs → /aws/lambda/orderflow-notify
         │
         └─ Can query for Lambda-specific metrics

5. Response sent to client:
   {"success": true, "orderId": "ORD-1718000000"}
   │
   └─ Final log entry created
      └─ Flows through entire pipeline again
```

---

## **EXAMPLE 2: Database Monitoring Flow**

### **How RDS Metrics Get to CloudWatch**

```
RDS PostgreSQL Instance
│
├─ Application Query
│  └─ "SELECT * FROM orders WHERE status = 'PENDING'"
│  └─ Duration: 450ms
│  └─ Rows: 25
│     │
│     └─ Reported as metric to CloudWatch:
│        Metric: AWS/RDS
│        ├─ CPUUtilization: 45%
│        ├─ DatabaseConnections: 8/10
│        ├─ ReadLatency: 450ms
│        └─ Queries: 1500/min
│
├─ RDS Monitoring Tab (auto-enabled)
│  └─ Every 60 seconds sends:
│     ├─ CPU usage
│     ├─ Memory usage
│     ├─ Disk I/O
│     ├─ Network I/O
│     └─ Database connections
│        │
│        └─ CloudWatch → Metrics → RDS
│           ├─ Dimension: DBInstanceIdentifier=orderflow
│           ├─ Period: 60 seconds
│           └─ Available for alarms
│
├─ Slow Query Log (if enabled)
│  └─ Query takes > 1 second
│  └─ Logged to:
│     /var/lib/mysql/slow.log
│     │
│     └─ RDS automatically sends to:
│        CloudWatch → Logs → /aws/rds/instance/orderflow/slowquery
│        │
│        └─ Can search:
│           fields @duration, @query
│           | filter @duration > 5000
│           | stats max(@duration) by @query
│
└─ Custom Metrics (from app)
   └─ Application logs:
      "duration": 450,
      "rowCount": 25
      │
      └─ CloudWatch Agent reads and sends:
         Namespace: OrderFlow
         Metric: DatabaseQueryLatency
         Value: 450
         Unit: Milliseconds
         Dimensions: Operation=SELECT, Table=orders
```

### **Viewing in AWS Console:**

```
1. CloudWatch → Metrics → RDS
   ├─ Select your instance
   ├─ View graphs:
   │  ├─ CPUUtilization (should stay < 80%)
   │  ├─ DatabaseConnections (track pool usage)
   │  ├─ ReadLatency (ms)
   │  └─ WriteLatency (ms)
   │
   └─ Create alarm: If CPUUtilization > 80%

2. CloudWatch → Logs → Log Groups → /aws/rds/instance/orderflow/slowquery
   ├─ View slow queries
   ├─ Search:
   │  fields @duration, @sql
   │  | stats count() by @sql
   │
   └─ Identify problematic queries

3. Performance Insights (if enabled)
   └─ RDS Dashboard → Performance Insights
      ├─ See active sessions
      ├─ Identify waiting queries
      └─ Find bottlenecks
```

---

## **EXAMPLE 3: Redis Monitoring Flow**

### **How ElastiCache Metrics Are Collected**

```
ElastiCache Redis Node
│
├─ Every 60 seconds, collects metrics:
│  ├─ CPUUtilization: 23%
│  ├─ NetworkBytesIn: 45,000 bytes
│  ├─ NetworkBytesOut: 12,000 bytes
│  ├─ CurrItems: 2,500
│  ├─ Evictions: 0
│  ├─ EngineCPUUtilization: 18%
│  └─ DatabaseMemoryUsagePercentage: 62%
│     │
│     └─ Sent to CloudWatch Metrics
│        Namespace: AWS/ElastiCache
│        Dimensions: CacheClusterId=orderflow, CacheNodeId=0001
│
├─ Stream Activity:
│  └─ app.js publishes message:
│     xAdd(stream: "orderflow:inbound", fields: {...})
│     │
│     └─ Redis logs internally:
│        "XADD orderflow:inbound * field1=value1 field2=value2"
│        │
│        └─ ElastiCache engine-log captures:
│           "2026-06-18 16:30:45 [13234] * 0x0000c1f0:0 
│            M 18 Jun 2026 16:30:45.123 * DB 0: 2500 keys (1000 expires)"
│           │
│           └─ Sent to CloudWatch Logs:
│              /aws/elasticache/orderflow/engine-log
│
└─ Memory Management:
   └─ Current usage: 1.5 GB / 2.4 GB (62%)
   │
   ├─ If usage > 90%:
   │  └─ Eviction starts (LRU)
   │  └─ Metric: Evictions increases
   │  └─ Alarm triggered:
   │     "Redis memory usage > 90%"
   │     └─ Action: Scale up to larger node
   │
   └─ Tracked in CloudWatch:
      ├─ Metric: DatabaseMemoryUsagePercentage
      ├─ Dimension: CacheClusterId=orderflow
      └─ Can create alarm for > 80%
```

### **Viewing in AWS Console:**

```
1. ElastiCache → Clusters → Select orderflow
   └─ Metrics tab:
      ├─ CPU Utilization (%)
      ├─ Memory Usage (%)
      ├─ Network Bytes In/Out
      ├─ Evictions
      └─ Replication Lag (ms)

2. CloudWatch → Logs → /aws/elasticache/orderflow/engine-log
   └─ Real-time engine activity

3. Create Alarm for Memory:
   CloudWatch → Alarms → Create
   ├─ Metric: DatabaseMemoryUsagePercentage
   ├─ Threshold: > 80%
   ├─ Action: SNS topic → email alert
```

---

## **EXAMPLE 4: Lambda & EventBridge Integration**

### **Complete Event Flow**

```
Step 1: Order Created
─────────────────────
User submits order:
POST /api/orders
{
  "userId": "user123",
  "userEmail": "user@example.com",
  "totalAmount": 100
}

Step 2: API Processing
──────────────────────
app.js receives request
│
└─ ordersService.saveOrder()
   ├─ Saves to RDS
   │  └─ Logger: "Database INSERT orders"
   │     Duration: 120ms
   │     RowCount: 1
   │     (logged to CloudWatch)
   │
   └─ Publishes to Redis Stream
      └─ Logger: "Message published to stream"
         Stream: orderflow:inbound
         MessageID: 1718000000-0
         (logged to CloudWatch)

Step 3: Publish to EventBridge
───────────────────────────────
await eventBridge.putEvents({
  Entries: [{
    Source: "order.service",
    DetailType: "Order Created",
    Detail: {
      "orderId": "ORD-1718000000",
      "userId": "user123",
      "userEmail": "user@example.com",
      "totalAmount": 100
    }
  }]
})

Logger: "Event published to EventBridge"
Duration: 350ms
EventID: abc123-def456
(logged to CloudWatch → /aws/orderflow/api)

Step 4: EventBridge Routes Event
────────────────────────────────
EventBridge Rule: orderflow-order-created
Pattern: {
  "source": ["order.service"],
  "detail-type": ["Order Created"]
}

Matches! ✓

Targets:
├─ Lambda: orderflow-notify
├─ SNS: send-alerts topic
└─ SQS: order-processing-queue

Step 5: Lambda Invocation
─────────────────────────
Lambda: orderflow-notify
│
├─ Triggered with event:
│  {
│    "source": "order.service",
│    "detail-type": "Order Created",
│    "detail": {
│      "orderId": "ORD-1718000000",
│      "userEmail": "user@example.com",
│      ...
│    }
│  }
│
├─ Function executes:
│  console.log("Processing order ORD-1718000000");
│  
│  Sends SES email:
│  To: user@example.com
│  Subject: "✓ Order ORD-1718000000 Confirmed!"
│  
│  ✓ Email sent: MessageID: xxx-yyy-zzz
│
├─ Function completes
│  Duration: 1250ms
│  Memory used: 128MB / 128MB
│  Return: { statusCode: 200, body: {...} }
│
└─ Lambda logs all output to CloudWatch:
   /aws/lambda/orderflow-notify
   
   Log entry:
   {
     "timestamp": "2026-06-18T16:30:46.500Z",
     "requestId": "abc-123-def",
     "functionName": "orderflow-notify",
     "duration": 1250,
     "memoryUsed": 128,
     "message": "Processing order ORD-1718000000",
     "result": "Email sent: xxx-yyy-zzz"
   }

Step 6: CloudWatch Metrics
──────────────────────────
CloudWatch automatically creates metrics:
Namespace: AWS/Lambda
MetricName: Duration
Value: 1250 ms

MetricName: Invocations
Value: 1

MetricName: Errors
Value: 0

MetricName: Throttles
Value: 0

Available at:
CloudWatch → Metrics → Lambda → orderflow-notify

Step 7: Monitoring Dashboard
──────────────────────────────
All these metrics feed into your dashboard:

OrderFlow Dashboard
├─ API Response Time: 350ms
├─ Database Duration: 120ms
├─ Redis Duration: 25ms
├─ Lambda Duration: 1250ms
├─ Total End-to-End: ~1750ms
├─ Event Published: ✓
├─ Lambda Invocations: 1
└─ Email Sent: ✓
```

### **Viewing the Complete Flow**

```
1. Application Flow Logs:
   CloudWatch → Logs → /aws/orderflow/api
   │
   └─ Search:
      fields @timestamp, @message, @duration
      | filter @message like /EventBridge/
      | stats avg(@duration) by @message

2. Lambda Execution Logs:
   CloudWatch → Logs → /aws/lambda/orderflow-notify
   │
   └─ View function output and errors

3. Metrics Dashboard:
   CloudWatch → Dashboards → OrderFlow-Full-Stack
   │
   └─ Graph showing:
      ├─ API latency (350ms)
      ├─ Lambda duration (1250ms)
      └─ Total end-to-end time (1750ms)

4. Trace Complete Flow:
   AWS X-Ray (if enabled)
   │
   └─ Shows service map:
      API → EventBridge → Lambda → SES
```

---

## **EXAMPLE 5: Creating Alarms & Responses**

### **Alarm: High API Response Time**

```
Alarm Triggered: API Response Time > 2000ms
│
├─ Condition detected:
│  Target Response Time: 2345ms (average over 5 min)
│  Threshold: 2000ms
│
├─ Alarm State: ALARM
│
├─ SNS Topic triggered:
│  OrderFlow-Alerts
│  │
│  ├─ Email sent to: devops@company.com
│  │  Subject: "🚨 CloudWatch Alarm: High API Response Time"
│  │  Body:
│  │  Alarm Name: OrderFlow-API-HighLatency
│  │  Current Value: 2345 ms
│  │  Threshold: 2000 ms
│  │  Alarm triggered at: 2026-06-18 16:35:00 UTC
│  │
│  ├─ Slack message posted:
│  │  🚨 [ALERT] OrderFlow API Latency High
│  │  Current: 2345ms | Threshold: 2000ms
│  │
│  └─ PagerDuty incident created:
│     Service: OrderFlow-API
│     Severity: Warning
│     Description: Response time exceeded threshold
│
├─ Investigation Steps:
│  1. Check dashboard:
│     CloudWatch → Dashboards → OrderFlow
│     └─ See metrics for:
│        ├─ Database query time
│        ├─ API CPU usage
│        ├─ Redis latency
│        ├─ RDS connections
│        └─ Lambda invocations
│
│  2. Query recent logs:
│     CloudWatch → Logs Insights
│     └─ Run query:
│        fields @timestamp, @duration, @message
│        | filter @duration > 2000
│        | stats count() by @message
│
│  3. Check database performance:
│     RDS → Performance Insights
│     └─ View active sessions at that time
│
│  4. Check Redis memory:
│     ElastiCache → orderflow → Metrics
│     └─ Memory usage % at that time
│
├─ Root Cause Analysis:
│  └─ Found: RDS CPU at 92%, 156 connections
│     Action: Kill idle connections
│     Impact: Latency drops to 450ms
│
└─ Alarm State: OK
   └─ Alert cleared
   └─ New email sent: "Alarm cleared"
```

---

## **EXAMPLE 6: Worker Logging**

### **How Inbound Worker Logs Flow**

```
Worker Process (Inbound)
WORKER_TYPE=inbound node src/workers/runner.js
│
├─ Connects to Redis Stream:
│  Stream: orderflow:inbound
│  Group: inbound-processors
│  Consumer: inbound-worker-1
│  │
│  └─ Logger entry:
│     {
│       "level": "info",
│       "message": "Inbound worker started",
│       "stream": "orderflow:inbound",
│       "group": "inbound-processors"
│     }
│
├─ Polls for messages (every 1 second):
│  XREADGROUP COUNT 1 STREAMS orderflow:inbound >
│  │
│  └─ No messages initially
│     Logger: "Waiting for messages"
│
├─ New Message Arrives! (published by API)
│  Message ID: 1718000000-0
│  Fields: {
│    orderId: "ORD-1718000000",
│    userId: "user123",
│    totalAmount: 100
│  }
│  │
│  └─ Logger entry:
│     {
│       "level": "info",
│       "message": "Order processing started",
│       "orderId": "ORD-1718000000",
│       "messageId": "1718000000-0",
│       "startTime": 1718000000123
│     }
│
├─ Processing Begins:
│  1. Query database:
│     SELECT * FROM orders WHERE id = 'ORD-1718000000'
│     Duration: 145ms
│     │
│     └─ Logger:
│        {
│          "level": "debug",
│          "message": "Database query",
│          "duration": 145,
│          "rowCount": 1
│        }
│
│  2. Update status:
│     UPDATE orders SET status = 'PROCESSING'
│     Duration: 89ms
│     │
│     └─ Logger:
│        {
│          "level": "debug",
│          "message": "Order status updated",
│          "duration": 89,
│          "status": "PROCESSING"
│        }
│
│  3. Publish to outbound stream:
│     XADD orderflow:outbound * orderId=ORD-1718000000...
│     Duration: 34ms
│     │
│     └─ Logger:
│        {
│          "level": "debug",
│          "message": "Message published to outbound stream",
│          "duration": 34,
│          "messageId": "1718000000-1"
│        }
│
├─ Acknowledge Message:
│  XACK orderflow:inbound inbound-processors 1718000000-0
│  │
│  └─ Logger:
│     {
│       "level": "info",
│       "message": "Order processing completed",
│       "orderId": "ORD-1718000000",
│       "totalDuration": 268,
│       "status": "PROCESSING"
│     }
│
└─ All logs sent to CloudWatch:
   /aws/orderflow/inbound-worker
   │
   └─ Can query:
      fields @timestamp, @duration, orderId
      | filter @message like /completed/
      | stats avg(@duration), max(@duration), count()
```

---

## **EXAMPLE 7: Custom Metrics from Application**

### **How Application Sends Custom Metrics**

```
app.js code:
───────────
router.post('/api/orders', async (req, res) => {
  const startTime = Date.now();
  
  try {
    // ... process order ...
    
    const processingTime = Date.now() - startTime;
    
    // 🔑 Send custom metric to CloudWatch
    const cloudwatch = new AWS.CloudWatch();
    
    await cloudwatch.putMetricData({
      Namespace: 'OrderFlow',
      MetricData: [
        {
          MetricName: 'OrderProcessingTime',
          Value: processingTime,
          Unit: 'Milliseconds',
          Timestamp: new Date(),
          Dimensions: [
            {
              Name: 'Service',
              Value: 'API'
            },
            {
              Name: 'Endpoint',
              Value: '/api/orders'
            },
            {
              Name: 'Method',
              Value: 'POST'
            }
          ]
        },
        {
          MetricName: 'OrderCount',
          Value: 1,
          Unit: 'Count',
          Timestamp: new Date()
        }
      ]
    }).promise();
    
    // Logs: Successfully published metrics
    res.json({ success: true });
    
  } catch (err) {
    logger.error({ error: err.message });
  }
});

Custom Metrics appear in CloudWatch:
───────────────────────────────────
CloudWatch → Metrics → Custom Namespaces
├─ OrderFlow
│  ├─ OrderProcessingTime
│  │  Dimensions:
│  │  ├─ Service=API
│  │  ├─ Endpoint=/api/orders
│  │  └─ Method=POST
│  │  Values: [234ms, 256ms, 189ms, 312ms, ...]
│  │
│  └─ OrderCount
│     Values: [1, 1, 1, 1, ...]
│
Can create graph:
├─ X-axis: Time
├─ Y-axis: OrderProcessingTime (avg)
├─ Period: 1 minute
├─ Statistic: Average
└─ Shows trend over time
```

---

## **Quick Commands Reference**

### **View Logs from EC2**
```bash
ssh -i orderflow-deploy.pem ubuntu@<elastic-ip>

# Real-time API logs
pm2 logs orderflow-api

# Real-time worker logs
pm2 logs orderflow-inbound

# View combined log file
tail -f ~/apps/orderflow/logs/combined.log

# Search for errors
grep ERROR ~/apps/orderflow/logs/combined.log | tail -20

# CloudWatch Agent status
sudo systemctl status amazon-cloudwatch-agent
```

### **Query Logs in CloudWatch Insights**
```
CloudWatch → Logs → Insights

Query 1 - All errors in last hour:
fields @timestamp, @message, error
| filter level = "ERROR" or ispresent(error)
| stats count() by error

Query 2 - API latency percentiles:
fields @duration
| filter @message like /Request/
| stats pct(@duration, 50), pct(@duration, 95), pct(@duration, 99)

Query 3 - Database query performance by operation:
fields operation, @duration
| filter ispresent(operation)
| stats avg(@duration), max(@duration), count() by operation

Query 4 - Worker processing rates:
fields orderId, @duration
| filter @logStream like /worker/
| stats count() as processed_count, avg(@duration) as avg_time by bin(5m)

Query 5 - Lambda errors:
fields @timestamp, @message, error
| filter @logStream like /lambda/ and ispresent(error)
| stats count()
```

---

