#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# Lambda Deployment Script — Phase 1
#
# Packages and deploys both Lambda functions:
#   - order-timeout-checker
#   - notification-sender
#
# Run AFTER setup-ssm.sh and BEFORE setup-eventbridge.sh
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
TIMEOUT_MINUTES="${TIMEOUT_MINUTES:-15}"
ENVIRONMENT="${ENVIRONMENT:-production}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LAMBDA_DIR="$(cd "$SCRIPT_DIR/../lambda" && pwd)"

echo "=== Lambda Deployment ==="
echo "Region: $REGION | Account: $ACCOUNT_ID"

# ── Fetch params from SSM ────────────────────────────────────────────────────
get_param() {
  aws ssm get-parameter --name "$1" --with-decryption \
    --region "$REGION" --query 'Parameter.Value' --output text 2>/dev/null || echo ""
}

DB_URL=$(get_param "/orderflow/DATABASE_URL")
SES_EMAIL=$(get_param "/orderflow/SES_SENDER_EMAIL")
SNS_ARN=$(get_param "/orderflow/SNS_TOPIC_ARN")

if [ -z "$DB_URL" ]; then
  echo "ERROR: /orderflow/DATABASE_URL not found. Run setup-ssm.sh first."
  exit 1
fi

# ── Create Lambda Execution Role ─────────────────────────────────────────────
LAMBDA_ROLE_ARN=$(aws iam create-role \
  --role-name orderflow-lambda-role \
  --assume-role-policy-document '{
    "Version":"2012-10-17",
    "Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]
  }' \
  --query 'Role.Arn' --output text 2>/dev/null || \
  aws iam get-role --role-name orderflow-lambda-role --query 'Role.Arn' --output text)

# Attach basic execution (CloudWatch Logs)
aws iam attach-role-policy \
  --role-name orderflow-lambda-role \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole 2>/dev/null || true

# VPC execution (for RDS access inside VPC)
aws iam attach-role-policy \
  --role-name orderflow-lambda-role \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole 2>/dev/null || true

# Custom inline policy: CloudWatch metrics, SES, SNS
aws iam put-role-policy \
  --role-name orderflow-lambda-role \
  --policy-name LambdaAppPolicy \
  --policy-document '{
    "Version":"2012-10-17",
    "Statement":[
      {"Effect":"Allow","Action":["cloudwatch:PutMetricData"],"Resource":"*"},
      {"Effect":"Allow","Action":["ses:SendEmail","ses:SendRawEmail"],"Resource":"*"},
      {"Effect":"Allow","Action":["sns:Publish"],"Resource":"*"}
    ]
  }'
echo "✅ IAM: orderflow-lambda-role"

# Wait for role propagation
sleep 10

# ── Package and deploy: order-timeout-checker ────────────────────────────────
echo ""
echo "Packaging order-timeout-checker..."
cd "$LAMBDA_DIR/order-timeout-checker"
npm install --only=production 2>/dev/null
zip -rq /tmp/order-timeout-checker.zip . -x "*.git*"

FUNC_EXISTS=$(aws lambda get-function \
  --function-name order-timeout-checker \
  --region "$REGION" 2>/dev/null && echo "yes" || echo "no")

if [ "$FUNC_EXISTS" = "no" ]; then
  aws lambda create-function \
    --function-name order-timeout-checker \
    --runtime nodejs20.x \
    --handler index.handler \
    --role "$LAMBDA_ROLE_ARN" \
    --zip-file fileb:///tmp/order-timeout-checker.zip \
    --timeout 60 \
    --memory-size 256 \
    --environment "Variables={DATABASE_URL=$DB_URL,TIMEOUT_MINUTES=$TIMEOUT_MINUTES,ENVIRONMENT=$ENVIRONMENT,AWS_REGION_VAL=$REGION}" \
    --region "$REGION" > /dev/null
  echo "✅ Created: order-timeout-checker"
else
  aws lambda update-function-code \
    --function-name order-timeout-checker \
    --zip-file fileb:///tmp/order-timeout-checker.zip \
    --region "$REGION" > /dev/null
  aws lambda update-function-configuration \
    --function-name order-timeout-checker \
    --timeout 60 \
    --memory-size 256 \
    --environment "Variables={DATABASE_URL=$DB_URL,TIMEOUT_MINUTES=$TIMEOUT_MINUTES,ENVIRONMENT=$ENVIRONMENT}" \
    --region "$REGION" > /dev/null
  echo "✅ Updated: order-timeout-checker"
fi

# ── Package and deploy: notification-sender ──────────────────────────────────
echo ""
echo "Packaging notification-sender..."
cd "$LAMBDA_DIR/notification-sender"
zip -rq /tmp/notification-sender.zip . -x "*.git*" "node_modules/*"

FUNC_EXISTS=$(aws lambda get-function \
  --function-name notification-sender \
  --region "$REGION" 2>/dev/null && echo "yes" || echo "no")

if [ "$FUNC_EXISTS" = "no" ]; then
  aws lambda create-function \
    --function-name notification-sender \
    --runtime nodejs20.x \
    --handler index.handler \
    --role "$LAMBDA_ROLE_ARN" \
    --zip-file fileb:///tmp/notification-sender.zip \
    --timeout 30 \
    --memory-size 128 \
    --environment "Variables={SES_SENDER_EMAIL=$SES_EMAIL,SNS_TOPIC_ARN=$SNS_ARN,AWS_REGION_VAL=$REGION}" \
    --region "$REGION" > /dev/null
  echo "✅ Created: notification-sender"
else
  aws lambda update-function-code \
    --function-name notification-sender \
    --zip-file fileb:///tmp/notification-sender.zip \
    --region "$REGION" > /dev/null
  echo "✅ Updated: notification-sender"
fi

echo ""
echo "=== Lambda Deployment Complete ==="
echo ""
echo "Next: Run setup-eventbridge.sh to create trigger rules"
echo ""
echo "Test manually:"
echo "  aws lambda invoke --function-name order-timeout-checker /tmp/out.json --region $REGION"
echo "  cat /tmp/out.json"
