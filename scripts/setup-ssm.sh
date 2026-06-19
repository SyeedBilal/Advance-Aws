#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# SSM Parameter Store Setup — store all secrets before launching EC2/ECS
#
# Run this FIRST before any other setup script.
# These params are fetched by EC2 userdata and ECS task definitions.
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"

echo "=== Setting up SSM Parameter Store ==="
echo "Region: $REGION"
echo ""
echo "You will be prompted for each secret value."
echo "These are stored as SecureString (encrypted with AWS KMS)."
echo ""

put_param() {
  local name=$1
  local description=$2
  local value=$3
  local type=${4:-SecureString}

  aws ssm put-parameter \
    --name "$name" \
    --description "$description" \
    --value "$value" \
    --type "$type" \
    --overwrite \
    --region "$REGION" > /dev/null

  echo "✅ $name"
}

# ── Required Parameters ──────────────────────────────────────────────────────
echo "Enter RDS PostgreSQL connection string:"
echo "  Format: postgres://admin:<password>@<rds-endpoint>:5432/orderflow"
read -r -s -p "  DATABASE_URL: " DB_URL
echo ""

echo "Enter ElastiCache Redis endpoint:"
echo "  Format: redis://<elasticache-endpoint>:6379"
read -r -s -p "  REDIS_URL: " REDIS_URL
echo ""

# ── Store Parameters ─────────────────────────────────────────────────────────
put_param "/orderflow/DATABASE_URL"    "OrderFlow RDS PostgreSQL connection string"  "$DB_URL"
put_param "/orderflow/REDIS_URL"       "OrderFlow ElastiCache Redis endpoint"        "$REDIS_URL"
put_param "/orderflow/AWS_REGION"      "AWS region for OrderFlow"                    "$REGION"       "String"
put_param "/orderflow/EVENTBRIDGE_BUS" "EventBridge custom bus name"                 "orderflow-bus" "String"

# Optional — needed for notification-sender Lambda
echo ""
echo "(Optional) Enter verified SES sender email (press Enter to skip):"
read -r -p "  SES_SENDER_EMAIL: " SES_EMAIL
if [ -n "$SES_EMAIL" ]; then
  put_param "/orderflow/SES_SENDER_EMAIL" "SES verified sender email" "$SES_EMAIL" "String"
fi

echo ""
echo "(Optional) Enter SNS topic ARN for notifications (press Enter to skip):"
read -r -p "  SNS_TOPIC_ARN: " SNS_ARN
if [ -n "$SNS_ARN" ]; then
  put_param "/orderflow/SNS_TOPIC_ARN" "SNS topic ARN for order notifications" "$SNS_ARN" "String"
fi

echo ""
echo "=== SSM Parameters Stored ==="
echo ""
echo "Verify:"
aws ssm describe-parameters \
  --filters "Key=Name,Values=/orderflow/" \
  --query 'Parameters[*].[Name,Type]' \
  --output table \
  --region "$REGION"
