# Step-by-Step: EC2 Deployment with CloudWatch Integration

---

## **PHASE 1: EC2 Instance Setup (30 minutes)**

### **Step 1.1: SSH into EC2**
```bash
ssh -i orderflow-deploy.pem ubuntu@<YOUR-ELASTIC-IP>
# Example: ssh -i orderflow-deploy.pem ubuntu@18.234.56.78
```

### **Step 1.2: Install Node.js 20**
```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Add NodeSource repository
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -

# Install Node.js
sudo apt install -y nodejs

# Verify
node --version     # v20.x.x
npm --version      # v10.x.x
```

### **Step 1.3: Install PM2 (Process Manager)**
```bash
# Install globally
sudo npm install -g pm2

# Enable automatic restart on reboot
sudo pm2 startup
# Copy the command it outputs and run it

# Save PM2 configuration
sudo pm2 save
```

### **Step 1.4: Install CloudWatch Agent Dependencies**
```bash
# Install PostgreSQL client (for testing DB)
sudo apt install -y postgresql-client

# Install Redis client (for testing cache)
sudo apt install -y redis-tools

# Install CloudWatch Agent
wget https://s3.amazonaws.com/amazoncloudwatch-agent/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb
sudo dpkg -i -E ./amazon-cloudwatch-agent.deb

# Verify installation
ls -la /opt/aws/amazon-cloudwatch-agent/
```

---

## **PHASE 2: Application Deployment (20 minutes)**

### **Step 2.1: Clone Application**
```bash
# Create application directory
cd ~
mkdir -p apps
cd apps

# Clone your repository
git clone https://github.com/your-org/orderflow.git
cd orderflow/backend

# Verify structure
ls -la
# You should see: package.json, src/, Dockerfile, etc.
```

### **Step 2.2: Install Dependencies**
```bash
# Install npm packages
npm install

# Verify critical packages
npm list pg redis express winston

# Expected output:
# ├── express@4.19.2
# ├── pg@8.12.0
# ├── redis@4.6.14
# └── winston@3.13.0
```

### **Step 2.3: Create .env File**
```bash
nano .env
```

**Paste this (replace with YOUR AWS values):**
```env
# Application
NODE_ENV=production
PORT=4000
LOG_LEVEL=info

# Database (Get from RDS Console → Connectivity)
DATABASE_URL=postgresql://postgres:YourStrongPassword@orderflow-xyz.us-east-1.rds.amazonaws.com:5432/orderflow

# Redis (Get from ElastiCache Console → Primary Endpoint)
REDIS_URL=redis://orderflow-abc.ng.0001.use1.cache.amazonaws.com:6379

# AWS Configuration (Get from IAM Console)
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=AKIA1234567890ABCDEF
AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY
EVENTBRIDGE_BUS=orderflow-bus

# CloudWatch
CLOUDWATCH_LOG_GROUP=/aws/orderflow/api
CLOUDWATCH_NAMESPACE=OrderFlow

# Worker Configuration
WORKER_TYPE=inbound
```

**Save:** Press `Ctrl+X` → `Y` → `Enter`

### **Step 2.4: Test Database Connection**
```bash
# Test PostgreSQL connection
psql \
  -h orderflow-xyz.us-east-1.rds.amazonaws.com \
  -U postgres \
  -d orderflow \
  -c "SELECT NOW();"

# When prompted, enter your database password
# Expected: Should return current timestamp

# Test Redis connection
redis-cli \
  -h orderflow-abc.ng.0001.use1.cache.amazonaws.com \
  -p 6379 \
  PING

# Expected: PONG
```

### **Step 2.5: Create Log Directory**
```bash
# Create logs folder
mkdir -p logs

# Set permissions
chmod 755 logs

# Create initial log files
touch logs/combined.log
touch logs/error.log
```

---

## **PHASE 3: Start Application Services (10 minutes)**

### **Step 3.1: Start API Server**
```bash
# Start API with PM2
cd /home/ubuntu/apps/orderflow/backend

pm2 start src/app.js \
  --name "orderflow-api" \
  --env production \
  --instances 2 \
  --exec-mode cluster

# View logs
pm2 logs orderflow-api

# Should see:
# {"level":"info","message":"OrderFlow API running","port":4000}
```

### **Step 3.2: Start Inbound Worker**
```bash
# Start inbound worker
WORKER_TYPE=inbound pm2 start src/workers/runner.js \
  --name "orderflow-inbound" \
  --env production

# View logs
pm2 logs orderflow-inbound

# Should see:
# {"level":"info","message":"Starting inbound worker"}
```

### **Step 3.3: Start Outbound Worker**
```bash
# Start outbound worker
WORKER_TYPE=outbound pm2 start src/workers/runner.js \
  --name "orderflow-outbound" \
  --env production

# View all processes
pm2 list

# Expected:
# id  name              namespace   version   mode  pid    status    restart  uptime
# 0   orderflow-api                 1.0.0     fork  12345  online    0        2m
# 1   orderflow-api                 1.0.0     fork  12346  online    0        2m
# 2   orderflow-inbound             1.0.0     fork  12347  online    0        2m
# 3   orderflow-outbound            1.0.0     fork  12348  online    0        1m
```

### **Step 3.4: Configure PM2 Auto-Restart**
```bash
# Save PM2 process list
pm2 save

# Enable startup on reboot
sudo env PATH=$PATH:/usr/bin /usr/lib/node_modules/pm2/bin/pm2 startup systemd -u ubuntu --hp /home/ubuntu

# Verify
pm2 info orderflow-api
```

---

## **PHASE 4: CloudWatch Agent Setup (15 minutes)**

### **Step 4.1: Create CloudWatch Agent Config**
```bash
# Create config directory
sudo mkdir -p /opt/aws/amazon-cloudwatch-agent/etc/

# Create config file
sudo nano /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json
```

**Paste this configuration:**
```json
{
  "metrics": {
    "namespace": "OrderFlow",
    "metrics_collected": {
      "cpu": {
        "measurement": [
          {"name": "cpu_usage_idle", "rename": "CPU_IDLE", "unit": "Percent"},
          {"name": "cpu_usage_iowait", "rename": "CPU_IOWAIT", "unit": "Percent"}
        ],
        "metrics_collection_interval": 60,
        "resources": ["*"],
        "totalcpu": true
      },
      "disk": {
        "measurement": [
          {"name": "used_percent", "rename": "DISK_USED", "unit": "Percent"}
        ],
        "metrics_collection_interval": 60,
        "resources": ["/"],
        "ignore_file_system_types": ["sysfs", "devtmpfs", "tmpfs"]
      },
      "mem": {
        "measurement": [
          {"name": "mem_used_percent", "rename": "MEM_USED", "unit": "Percent"}
        ],
        "metrics_collection_interval": 60
      },
      "netstat": {
        "measurement": [
          {"name": "tcp_established", "rename": "TCP_CONNECTIONS", "unit": "Count"}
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
            "file_path": "/home/ubuntu/apps/orderflow/backend/logs/combined.log",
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

**Save:** Press `Ctrl+X` → `Y` → `Enter`

### **Step 4.2: Start CloudWatch Agent**
```bash
# Start the agent
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -a fetch-config \
  -m ec2 \
  -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json

# Verify it's running
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -m ec2 \
  -a query

# Expected: "running"
```

### **Step 4.3: Verify Logs in CloudWatch**
```bash
# Wait 2 minutes for logs to appear, then check:
# AWS Console → CloudWatch → Logs → Log Groups
# ✓ /aws/orderflow/api (should have entries)
# ✓ /aws/orderflow/workers (should have entries)
# ✓ /aws/ec2/system (should have entries)
```

---

## **PHASE 5: Test the Complete Setup (10 minutes)**

### **Step 5.1: Test API Endpoint**
```bash
# From your local machine (NOT EC2):
curl -X POST http://<YOUR-ELASTIC-IP>:4000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "test-user",
    "userEmail": "test@example.com",
    "items": [{"name": "Test Product", "quantity": 1, "price": 99.99}],
    "totalAmount": 99.99
  }'

# Expected response:
# {"success": true, "orderId": "ORD-1718000000"}
```

### **Step 5.2: Check Real-Time Logs on EC2**
```bash
# SSH back into EC2
ssh -i orderflow-deploy.pem ubuntu@<ELASTIC-IP>

# View API logs
pm2 logs orderflow-api --lines 50

# You should see:
# [api] {"level":"info","message":"Order created","orderId":"ORD-1718000000"}
# [api] {"level":"http","method":"POST","url":"/api/orders","statusCode":201,"duration":"145ms"}
```

### **Step 5.3: Check CloudWatch Logs**
```bash
# AWS Console → CloudWatch → Logs → Log Groups
# → /aws/orderflow/api → Log Streams → (latest timestamp)
# 
# Click on the log stream and search for:
# - "Order created"
# - "statusCode": 201
#
# You should see your API request logged!
```

### **Step 5.4: Check Metrics**
```bash
# AWS Console → CloudWatch → Metrics
# → Custom Namespaces → OrderFlow
#
# You should see:
# ✓ CPU metrics (CPU_IDLE, CPU_IOWAIT)
# ✓ Memory metrics (MEM_USED)
# ✓ Disk metrics (DISK_USED)
```

---

## **PHASE 6: Create CloudWatch Dashboard (15 minutes)**

### **Step 6.1: Create Dashboard**
```
AWS Console → CloudWatch → Dashboards → Create Dashboard
Name: OrderFlow-Monitoring
```

### **Step 6.2: Add Widgets**

**Widget 1: API Response Time**
- Type: Line graph
- Metric: `/aws/orderflow/api` → Logs → `@duration`
- Period: 1 minute
- Statistic: Average

**Widget 2: Error Rate**
- Type: Line graph
- Metric: Custom → OrderFlow → APIErrors
- Period: 1 minute
- Statistic: Sum

**Widget 3: Active Connections**
- Type: Line graph
- Metric: OrderFlow → TCP_CONNECTIONS
- Period: 1 minute
- Statistic: Average

**Widget 4: Memory Usage**
- Type: Line graph
- Metric: OrderFlow → MEM_USED
- Period: 1 minute
- Statistic: Average
- Alarm threshold: 80%

**Widget 5: Disk Usage**
- Type: Line graph
- Metric: OrderFlow → DISK_USED
- Period: 1 minute
- Statistic: Average
- Alarm threshold: 85%

**Widget 6: Recent Logs**
- Type: Logs Insights
- Query:
```
fields @timestamp, @message, @duration
| filter @message like /Order|Error/
| stats count() by @message
```

---

## **PHASE 7: Create Alarms (20 minutes)**

### **Step 7.1: API Latency Alarm**
```
CloudWatch → Alarms → Create Alarm
├─ Metric: OrderFlow → API Response Time
├─ Statistic: Average
├─ Period: 5 minutes
├─ Threshold: 2000 milliseconds
├─ Comparison: Greater than or equal
├─ Datapoints to alarm: 2 out of 2
├─ Alarm actions: SNS Topic "OrderFlow-Alerts"
└─ Notification: Send to devops@company.com
```

### **Step 7.2: Database Connection Alarm**
```
CloudWatch → Alarms → Create Alarm
├─ Metric: AWS/RDS → DatabaseConnections
├─ Statistic: Average
├─ Period: 5 minutes
├─ Threshold: 8 (if pool size is 10)
├─ Comparison: Greater than or equal
├─ Alarm actions: SNS Topic "OrderFlow-Alerts"
```

### **Step 7.3: Memory Usage Alarm**
```
CloudWatch → Alarms → Create Alarm
├─ Metric: OrderFlow → MEM_USED
├─ Statistic: Average
├─ Period: 5 minutes
├─ Threshold: 80 (percent)
├─ Comparison: Greater than
├─ Alarm actions: SNS Topic "OrderFlow-Alerts"
```

### **Step 7.4: Error Rate Alarm**
```
CloudWatch → Logs Insights → Create Alarm
Query:
fields @level
| filter @level = "ERROR"
| stats count() as error_count

├─ Threshold: 10 errors
├─ Period: 5 minutes
├─ Alarm actions: SNS Topic "OrderFlow-Alerts"
```

---

## **PHASE 8: Test Monitoring (10 minutes)**

### **Step 8.1: Simulate API Activity**
```bash
# From local machine, run this script:
for i in {1..10}; do
  curl -X POST http://<ELASTIC-IP>:4000/api/orders \
    -H "Content-Type: application/json" \
    -d "{
      \"userId\": \"user-$i\",
      \"userEmail\": \"user$i@test.com\",
      \"items\": [{\"name\": \"Product $i\", \"price\": $((100 + i*10))}],
      \"totalAmount\": $((100 + i*10))
    }" \
    -s > /dev/null
  
  echo "Request $i sent"
  sleep 2
done

# This generates 10 orders over 20 seconds
```

### **Step 8.2: Monitor in Real-Time**
```bash
# SSH into EC2
ssh -i orderflow-deploy.pem ubuntu@<ELASTIC-IP>

# Watch logs
pm2 logs orderflow-api

# In another terminal:
# Watch system metrics
watch -n 5 'free -h && df -h / && top -bn1 | head -3'
```

### **Step 8.3: View in CloudWatch**
```
AWS Console:
1. CloudWatch → Dashboards → OrderFlow-Monitoring
   └─ Refresh page
   └─ See metrics updating in real-time

2. CloudWatch → Logs → /aws/orderflow/api
   └─ Click latest log stream
   └─ Should see 10 orders logged

3. CloudWatch → Logs Insights
   └─ Run:
      fields orderId, @duration
      | stats count() as total, avg(@duration) as avg_time
   └─ Should show: total=10, avg_time=~150ms

4. CloudWatch → Metrics → OrderFlow
   └─ See: TCP_CONNECTIONS increased, MEM_USED changed, CPU activity
```

---

## **PHASE 9: Verify Worker Processing**

### **Step 9.1: Check Worker Logs**
```bash
# SSH into EC2
pm2 logs orderflow-inbound --lines 100

# Expected output:
# [inbound] {"level":"info","message":"Starting inbound worker"}
# [inbound] {"level":"info","message":"Waiting for messages"}
# [inbound] {"level":"info","message":"Message received","orderId":"ORD-1718000000"}
# [inbound] {"level":"info","message":"Order processed","duration":234}
```

### **Step 9.2: Check Redis Streams**
```bash
# SSH into EC2
redis-cli -h orderflow-abc.ng.0001.use1.cache.amazonaws.com

# Inside redis-cli:
XLEN orderflow:inbound
# Should return the number of messages in stream

XLEN orderflow:outbound
# Should return the number of messages

# View consumer groups
XINFO GROUPS orderflow:inbound

# Exit
exit
```

---

## **Troubleshooting Checklist**

| Issue | Solution |
|-------|----------|
| API won't start | Check `.env` file, test DB connection: `psql -h ... -d orderflow -c "SELECT 1;"` |
| Redis connection fails | Verify ElastiCache security group allows EC2 IP on port 6379 |
| Logs not in CloudWatch | Check CloudWatch Agent: `sudo systemctl status amazon-cloudwatch-agent` |
| Metrics not appearing | Wait 2-3 minutes, verify CloudWatch Agent config, check IAM role |
| Worker not processing | Verify `WORKER_TYPE` env var, check Redis connection, view worker logs |
| High memory usage | Check PM2: `pm2 kill` and restart, or increase EC2 memory |
| API latency high | Check RDS CPU usage, Redis memory, add database indexes |

---

## **Production Checklist**

- [ ] All 3 services running (API, Inbound Worker, Outbound Worker)
- [ ] PM2 configured for auto-restart on reboot
- [ ] CloudWatch Agent collecting metrics
- [ ] Logs appearing in CloudWatch Log Groups
- [ ] Dashboard created with key metrics
- [ ] Alarms configured and tested
- [ ] RDS backups enabled (7+ days retention)
- [ ] Redis snapshots enabled
- [ ] SSL/TLS certificate installed
- [ ] Load balancer configured (optional)
- [ ] Auto-scaling policies set (optional)

---

## **Next Steps**

1. **Deploy Lambda Functions** → MONITORING-GUIDE.md Phase 4
2. **Set up EventBridge Rules** → MONITORING-GUIDE.md Phase 4
3. **Configure SNS/Email Alerts** → Link alarms to SNS topics
4. **Backup Strategy** → Set up automated RDS/Redis backups
5. **Load Testing** → Use Apache JMeter or AWS Load Tester
6. **Documentation** → Create runbook for common issues

