#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# EventBridge Setup — Custom Bus, Rules, and Lambda Targets
#
# Creates:
#   1. Custom event bus: orderflow-bus
#   2. Rule 1: Scheduled — rate(5 min) → order-timeout-checker Lambda
#   3. Rule 2: Pattern match — OrderCompleted → notification-sender Lambda
#
# Run AFTER deploying Lambda functions
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUS_NAME="orderflow-bus"

echo "=== Setting up EventBridge ==="
echo "Region: $REGION | Account: $ACCOUNT_ID | Bus: $BUS_NAME"

# ── 1. Create Custom Event Bus ──────────────────────────────────────────────
BUS_ARN=$(aws events create-event-bus \
  --name "$BUS_NAME" \
  --region "$REGION" \
  --query 'EventBusArn' \
  --output text 2>/dev/null || \
  aws events describe-event-bus \
    --name "$BUS_NAME" \
    --region "$REGION" \
    --query 'Arn' \
    --output text)
echo "✅ Event bus: $BUS_ARN"

# ── Lambda ARNs ─────────────────────────────────────────────────────────────
TIMEOUT_CHECKER_ARN="arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:order-timeout-checker"
NOTIF_SENDER_ARN="arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:notification-sender"

# ── 2. Rule: Scheduled — every 5 minutes ────────────────────────────────────
aws events put-rule \
  --name "orderflow-timeout-check" \
  --schedule-expression "rate(5 minutes)" \
  --state ENABLED \
  --description "Checks for timed-out orders every 5 minutes" \
  --region "$REGION"

aws events put-targets \
  --rule "orderflow-timeout-check" \
  --targets "Id=TimeoutCheckerLambda,Arn=$TIMEOUT_CHECKER_ARN" \
  --region "$REGION"

# Grant EventBridge permission to invoke the Lambda
aws lambda add-permission \
  --function-name order-timeout-checker \
  --statement-id EventBridgeScheduled \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn "arn:aws:events:${REGION}:${ACCOUNT_ID}:rule/orderflow-timeout-check" \
  --region "$REGION" 2>/dev/null || true

echo "✅ Rule: orderflow-timeout-check → order-timeout-checker (every 5 min)"

# ── 3. Rule: Pattern match — OrderCompleted events ──────────────────────────
PATTERN=$(cat << 'PATTERN'
{
  "source": ["orderflow.api"],
  "detail-type": ["OrderCompleted"]
}
PATTERN
)

aws events put-rule \
  --name "orderflow-order-completed" \
  --event-bus-name "$BUS_NAME" \
  --event-pattern "$PATTERN" \
  --state ENABLED \
  --description "Triggers notification-sender when an order is completed" \
  --region "$REGION"

aws events put-targets \
  --rule "orderflow-order-completed" \
  --event-bus-name "$BUS_NAME" \
  --targets "Id=NotificationSenderLambda,Arn=$NOTIF_SENDER_ARN" \
  --region "$REGION"

# Grant permission for custom bus rule
aws lambda add-permission \
  --function-name notification-sender \
  --statement-id EventBridgeCustomBus \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn "arn:aws:events:${REGION}:${ACCOUNT_ID}:rule/${BUS_NAME}/orderflow-order-completed" \
  --region "$REGION" 2>/dev/null || true

echo "✅ Rule: orderflow-order-completed → notification-sender (pattern match)"

# ── 4. Test — Send a test event ─────────────────────────────────────────────
echo ""
echo "Sending test event to $BUS_NAME..."
aws events put-events \
  --entries '[{
    "Source": "orderflow.api",
    "DetailType": "OrderCompleted",
    "Detail": "{\"orderId\":\"test-123\",\"userId\":\"user-001\",\"userEmail\":\"test@example.com\",\"totalAmount\":\"99.99\",\"completedAt\":\"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'\"}",
    "EventBusName": "'"$BUS_NAME"'"
  }]' \
  --region "$REGION"

echo "✅ Test event sent — check CloudWatch Logs for notification-sender"
echo ""
echo "=== EventBridge Setup Complete ==="
echo "Console: https://$REGION.console.aws.amazon.com/events/home?region=$REGION"
