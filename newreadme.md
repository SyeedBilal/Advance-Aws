Complete Manual Deployment Implementation Plan
PHASE 1: AWS Infrastructure Setup (AWS Console)
1.1 VPC & Security Setup
Go to VPC Dashboard

Create VPC (CIDR: 10.0.0.0/16)
Create 2 Subnets:
Public Subnet: 10.0.1.0/24 (for EC2)
Private Subnet: 10.0.2.0/24 (for RDS/ElastiCache)
Create Internet Gateway → Attach to VPC
Create NAT Gateway (for private resources)
Create Security Groups (3 groups):

EC2-SG: Inbound rules (22, 80, 443, 4000)
RDS-SG: Inbound rule (5432 from EC2-SG)
Redis-SG: Inbound rule (6379 from EC2-SG)
1.2 RDS PostgreSQL Setup
RDS Dashboard → Create Database

Engine: PostgreSQL 15+
DB Instance Class: db.t3.small (dev) / db.t3.medium (prod)
Storage: 20 GB
Multi-AZ: Yes (for production)
VPC: Select your VPC
DB Subnet Group: Create new
Security Group: Select RDS-SG
DB Name: orderflow
Master Username: postgres
Master Password: Generate strong password
Backup Retention: 7 days
After Creation:

Copy Endpoint (format: postgres-xxxxx.us-east-1.rds.amazonaws.com)
Go to Connectivity tab for details
Note the port (default: 5432)
1.3 ElastiCache Redis Setup
ElastiCache Dashboard → Create Cluster

Engine: Redis (latest)
Node Type: cache.t3.micro (dev) / cache.r6g.large (prod)
Number of Nodes: 1
VPC: Select your VPC
Subnet Group: Create new
Security Group: Select Redis-SG
Enable Automatic Failover: Yes
Encryption at rest: Yes
Encryption in transit: Yes
After Creation:

Copy Primary Endpoint (format: orderflow-xxxxx.ng.0001.use1.cache.amazonaws.com:6379)
1.4 EC2 Instance Setup
EC2 Dashboard → Launch Instance

AMI: Ubuntu Server 24.04 LTS
Instance Type: t3.medium
Key Pair: Create new (orderflow-deploy.pem) ← Save safely
Network: Select your VPC → Public Subnet
Security Group: EC2-SG
Storage: 30 GB gp3
Elastic IP: Allocate & associate
After Launch:

Copy Elastic IP Address (e.g., 18.234.56.78)
SSH into instance: ssh -i orderflow-deploy.pem ubuntu@<elastic-ip>
1.5 IAM User for Application
IAM Dashboard → Create User

Username: orderflow-app
Access type: Programmatic access
Attach Policies:

CloudWatchLogsFullAccess (for logging)
AmazonEventBridgeFullAccess (for async events)
SecretsManagerReadWrite (optional, for credentials)
Copy Access Keys → Save in .env file

PHASE 2: EC2 Application Deployment
2.1 On EC2 Instance - Install Prerequisites
2.2 Clone & Setup Application
2.3 Create .env File with AWS Endpoints
Paste this (replace with your actual AWS endpoints):

Save: Ctrl+X → Y → Enter

2.4 Test Database Connection
2.5 Start Services with PM2
PHASE 3: Logging & Monitoring Setup
3.1 CloudWatch Log Groups (AWS Console)
Step 1: Create Log Groups

Go to CloudWatch Dashboard → Logs → Log Groups

Create 4 Log Groups:

/aws/orderflow/api
/aws/orderflow/inbound-worker
/aws/orderflow/outbound-worker
/aws/orderflow/lambda
For each, set Retention: 14 days

Step 2: Connect Application Logs

Modify logger.js to send logs to CloudWatch
3.2 Create CloudWatch Metrics
Step 3: Custom Metrics Dashboard

Go to CloudWatch → Dashboards → Create Dashboard → OrderFlow-Monitoring
Add Widgets:

Metric	Dimension	Threshold	Action
API Response Time	Average	> 2000ms	Create Alarm
HTTP 5xx Errors	Sum	> 5/min	SNS Email
DB Connections	Average	> 8/10	PagerDuty Alert
Redis Memory	Percentage	> 80%	Scale Up
Worker Processing Rate	Sum	< 10/min	Check Logs
3.3 Create Alarms
Go to CloudWatch → Alarms → Create Alarm
Configure alarms for:
High error rate
High latency
Database CPU > 80%
Redis memory > 80%
EC2 CPU > 85%
PHASE 4: Lambda & EventBridge Practice
4.1 Create Lambda Functions (AWS Console)
Function 1: Order Notification Handler

Go to Lambda Dashboard → Create Function

Function Name: orderflow-notify
Runtime: Node.js 20.x
Execution Role: Create → select CloudWatch Logs access
Function Code:

Deploy & Test
Function 2: Order Timeout Checker

Create Function: orderflow-timeout-checker
Trigger: Scheduled (EventBridge rule every 5 minutes)
Code: Query RDS for orders stuck in PROCESSING state for > 30 min
Function 3: Daily Report Generator

Create Function: orderflow-daily-report
Trigger: Scheduled (Daily at 9 AM UTC)
Code: Query database, generate report, send email
4.2 Create EventBridge Rules
Rule 1: Order Created Event

Go to EventBridge → Rules → Create Rule
Name: orderflow-order-created
Event Bus: orderflow-bus (create if doesn't exist)
Event Pattern:
Target: Lambda function orderflow-notify
Rule 2: Scheduled Timeout Check

Create Rule: orderflow-timeout-check-schedule
Pattern: Schedule expression
Value: rate(5 minutes)
Target: Lambda orderflow-timeout-checker
Rule 3: Scheduled Daily Report

Create Rule: orderflow-daily-report-schedule
Pattern: Schedule expression
Value: cron(0 9 * * ? *) (9 AM UTC daily)
Target: Lambda orderflow-daily-report
PHASE 5: API Testing & Integration
5.1 Test API Endpoints
5.2 Monitor in Real-Time
PHASE 6: Production Hardening
6.1 Security
Enable SSL/TLS (use AWS Certificate Manager)
Setup Application Load Balancer (ALB)
Enable VPC Flow Logs
Enable CloudTrail
6.2 Backup & Recovery
RDS automated backups: 7 days
Enable Multi-AZ for RDS
Redis snapshot configuration
Document recovery procedures
6.3 Cost Optimization
Use Reserved Instances for EC2
Set up CloudWatch alarms for budget
Auto-scale workers based on Redis stream backlog
TROUBLESHOOTING COMMON ISSUES
Error	Cause	Solution
DATABASE_URL not set	Missing .env	Create .env with RDS endpoint
Connection refused (5432)	RDS SG blocking	Update RDS security group
Redis connection timeout	ElastiCache SG	Update ElastiCache security group
WORKER_TYPE env var not set	Environment variable missing	Add WORKER_TYPE=inbound/outbound in PM2
High API latency	DB query slow	Check RDS CPU, add indexes
Redis memory full	Stream backlog	Increase ElastiCache node size
Quick Reference: AWS Endpoints Locations
RDS: RDS Dashboard → Databases → Connectivity & Security
ElastiCache: ElastiCache Dashboard → Clusters → Endpoint
EC2 IP: EC2 Dashboard → Instances → Elastic IPs
Lambda: Lambda Dashboard → Functions
EventBridge: EventBridge Dashboard → Rules
CloudWatch: CloudWatch Dashboard → All metrics