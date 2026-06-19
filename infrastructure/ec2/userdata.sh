#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# EC2 User Data Bootstrap Script — OrderFlow Phase 1
#
# Run on: Ubuntu 22.04 LTS (t3.micro)
# Installs: Node.js 20, PM2, CloudWatch Agent, app from GitHub
#
# IMPORTANT: Set these SSM parameters BEFORE launching EC2:
#   /orderflow/DATABASE_URL    → postgres://user:pass@<RDS_ENDPOINT>:5432/orderflow
#   /orderflow/REDIS_URL       → redis://<ELASTICACHE_ENDPOINT>:6379
#   /orderflow/AWS_REGION      → us-east-1
#   /orderflow/EVENTBRIDGE_BUS → orderflow-bus
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail
exec > >(tee /var/log/userdata.log | logger -t userdata -s 2>/dev/console) 2>&1

echo "=== OrderFlow EC2 Bootstrap starting ==="

# ── System updates ─────────────────────────────────────────────────────────
apt-get update -y
apt-get install -y curl git unzip awscli jq

# ── Node.js 20 ─────────────────────────────────────────────────────────────
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs

echo "Node: $(node --version), npm: $(npm --version)"

# ── PM2 (process manager) ──────────────────────────────────────────────────
npm install -g pm2

# ── CloudWatch Agent ───────────────────────────────────────────────────────
wget -q https://s3.amazonaws.com/amazoncloudwatch-agent/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb
dpkg -i amazon-cloudwatch-agent.deb

# CloudWatch Agent config — ships app logs to CloudWatch
cat > /opt/aws/amazon-cloudwatch-agent/bin/config.json << 'CWCONFIG'
{
  "logs": {
    "logs_collected": {
      "files": {
        "collect_list": [
          {
            "file_path": "/app/logs/api.log",
            "log_group_name": "/orderflow/api",
            "log_stream_name": "{instance_id}",
            "timezone": "UTC"
          },
          {
            "file_path": "/app/logs/inbound-worker.log",
            "log_group_name": "/orderflow/inbound-worker",
            "log_stream_name": "{instance_id}",
            "timezone": "UTC"
          },
          {
            "file_path": "/app/logs/outbound-worker.log",
            "log_group_name": "/orderflow/outbound-worker",
            "log_stream_name": "{instance_id}",
            "timezone": "UTC"
          }
        ]
      }
    }
  },
  "metrics": {
    "namespace": "OrderFlow/EC2",
    "metrics_collected": {
      "cpu": { "measurement": ["cpu_usage_idle", "cpu_usage_user"] },
      "mem": { "measurement": ["mem_used_percent"] },
      "disk": { "measurement": ["disk_used_percent"], "resources": ["/"] }
    }
  }
}
CWCONFIG

/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -a fetch-config -m ec2 \
  -c file:/opt/aws/amazon-cloudwatch-agent/bin/config.json -s

# ── Fetch secrets from SSM Parameter Store ─────────────────────────────────
REGION=$(curl -s http://169.254.169.254/latest/meta-data/placement/region)

get_param() {
  aws ssm get-parameter \
    --name "$1" \
    --with-decryption \
    --region "$REGION" \
    --query 'Parameter.Value' \
    --output text 2>/dev/null || echo ""
}

DATABASE_URL=$(get_param "/orderflow/DATABASE_URL")
REDIS_URL=$(get_param "/orderflow/REDIS_URL")
AWS_REGION_VAL=$(get_param "/orderflow/AWS_REGION")
EVENTBRIDGE_BUS=$(get_param "/orderflow/EVENTBRIDGE_BUS")

if [ -z "$DATABASE_URL" ]; then
  echo "ERROR: /orderflow/DATABASE_URL SSM parameter not found!"
  exit 1
fi

# ── Clone application ──────────────────────────────────────────────────────
# Replace with your actual repo URL
REPO_URL=${APP_REPO_URL:-"https://github.com/yourusername/orderflow.git"}
APP_DIR="/app"

if [ -d "$APP_DIR" ]; then
  cd "$APP_DIR" && git pull
else
  git clone "$REPO_URL" "$APP_DIR"
fi

cd "$APP_DIR/backend"
mkdir -p logs
npm install --only=production

# ── Write .env file ────────────────────────────────────────────────────────
cat > "$APP_DIR/backend/.env" << EOF
NODE_ENV=production
PORT=4000
DATABASE_URL=${DATABASE_URL}
REDIS_URL=${REDIS_URL}
AWS_REGION=${AWS_REGION_VAL:-us-east-1}
EVENTBRIDGE_BUS=${EVENTBRIDGE_BUS}
LOG_LEVEL=info
EOF

# ── PM2 ecosystem config ───────────────────────────────────────────────────
cat > "$APP_DIR/ecosystem.config.js" << 'PM2CONFIG'
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'src/app.js',
      cwd: '/app/backend',
      instances: 2,
      exec_mode: 'cluster',
      env_file: '/app/backend/.env',
      out_file: '/app/logs/api.log',
      error_file: '/app/logs/api.log',
      log_date_format: '',   // Let Winston handle timestamps
      merge_logs: true,
    },
    {
      name: 'inbound-worker',
      script: 'src/workers/runner.js',
      cwd: '/app/backend',
      instances: 2,
      env_file: '/app/backend/.env',
      env: { WORKER_TYPE: 'inbound', SERVICE_NAME: 'orderflow-inbound-worker' },
      out_file: '/app/logs/inbound-worker.log',
      error_file: '/app/logs/inbound-worker.log',
      merge_logs: true,
    },
    {
      name: 'outbound-worker',
      script: 'src/workers/runner.js',
      cwd: '/app/backend',
      instances: 2,
      env_file: '/app/backend/.env',
      env: { WORKER_TYPE: 'outbound', SERVICE_NAME: 'orderflow-outbound-worker' },
      out_file: '/app/logs/outbound-worker.log',
      error_file: '/app/logs/outbound-worker.log',
      merge_logs: true,
    },
  ],
};
PM2CONFIG

# ── Start with PM2 ─────────────────────────────────────────────────────────
cd "$APP_DIR"
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd -u ubuntu --hp /home/ubuntu | tail -1 | bash

echo "=== OrderFlow EC2 Bootstrap complete ==="
echo "API: http://$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4):4000/health"
