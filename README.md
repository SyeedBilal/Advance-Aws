# OrderFlow — AWS DevOps Practice Platform

This repository is a comprehensive, hands-on environment designed for practicing modern AWS DevOps and Cloud Architecture.

It starts as a local, fully containerized application (React frontend, Node.js + Express backend, PostgreSQL, and Redis Streams). It provides a smooth migration path to increasingly advanced AWS architectures:

1. **Phase 0:** Local Docker Compose (You are here).
2. **Phase 1:** EC2 + RDS + ElastiCache + S3 + Lambda + EventBridge + CloudWatch.
3. **Phase 2:** ECS Fargate + ECR + ALB + Auto-Scaling + Deep Observability.

## 🏗️ Architecture: The "OrderFlow" App

We're simulating an e-commerce order processing pipeline:

1. **Frontend:** React + Vite UI for creating and viewing orders.
2. **API:** Node.js Express backend that handles HTTP requests.
3. **Database:** PostgreSQL stores persistent order state.
4. **Streams:** Redis Streams handles async event processing (`orderflow:inbound` and `orderflow:outbound`).
5. **Workers:** Two separate worker processes reading from the Redis Streams to process and update orders.

## 🚀 Getting Started Locally

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.

### 1. Boot the Stack
Navigate to the `infrastructure/docker/` directory and bring up the cluster:

```bash
cd infrastructure/docker
docker-compose up --build -d
```

This will build the local frontend, backend, and worker containers, then start them alongside PostgreSQL and Redis.

### 2. Verify Services
- **Frontend (React UI):** [http://localhost:3000](http://localhost:3000)
- **Backend API:** [http://localhost:4000/health](http://localhost:4000/health)

You can place test orders in the UI and watch them immediately transition from `PENDING` -> `PROCESSING` -> `COMPLETED` as the backend background stream workers process them.

### 3. Viewing Local Logs
To see the stream workers doing their job:

```bash
cd infrastructure/docker
docker-compose logs -f inbound-worker outbound-worker backend
```

## ☁️ Migrating to AWS

When you are ready to practice AWS services, head over to the detailed scripts and configurations in the following directories:

### Directory Structure Overview
- `infrastructure/ec2/` — Contains the `userdata.sh` bootstrap script for running Node.js via PM2 on EC2.
- `infrastructure/ecs/` — Contains ECS task definitions and the massive `setup-ecs.sh` deployment script that provisions ECR, clusters, IAM roles, ALB, and Fargate services.
- `infrastructure/eventbridge/` — Scripts for EventBridge rules, scheduling, and custom event buses.
- `infrastructure/cloudwatch/` — Scripts to create Log Groups, Metric Filters on structured JSON logs, SNS Alarms, and Dashboards.
- `lambda/` — Two Serverless Lambda functions (`order-timeout-checker` and `notification-sender`).
- `scripts/` — Helper scripts like `deploy-frontend-s3.sh`, `deploy-lambda.sh`, and `setup-ssm.sh` (Parameter store).

### General Workflow for AWS Deployment:
1. **Network & Storage:** Create your VPC, RDS PostgreSQL instance, and ElastiCache Redis cluster.
2. **Secrets:** Run `scripts/setup-ssm.sh` to inject your DB and Redis URLs securely into AWS Parameter Store.
3. **Deploy Compute:** Follow the instructions in the respective scripts (e.g., EC2 userdata, or running `infrastructure/ecs/setup-ecs.sh`).
4. **Deploy Serverless:** Run `scripts/deploy-lambda.sh`.
5. **Deploy Frontend:** Run `scripts/deploy-frontend-s3.sh`.
6. **Set up Observability:** Run `infrastructure/cloudwatch/setup-cloudwatch.sh`.

Happy Building!
