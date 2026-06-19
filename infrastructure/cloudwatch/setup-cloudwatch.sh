#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# CloudWatch Log Groups + Metric Filters + Alarms + Dashboard
# Run this ONCE to set up all observability infrastructure
#
# Prerequisites:
#   - aws CLI configured with appropriate IAM permissions
#   - SNS topic for alerts (created by this script)
#   - Set ALERT_EMAIL below
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
ALERT_EMAIL="${ALERT_EMAIL:-your@email.com}"
NAMESPACE="OrderFlow"
RETENTION_DAYS=7

echo "=== Setting up CloudWatch Observability ==="
echo "Region: $REGION | Namespace: $NAMESPACE"

# ── 1. Create Log Groups ────────────────────────────────────────────────────
LOG_GROUPS=(
  "/orderflow/api"
  "/orderflow/inbound-worker"
  "/orderflow/outbound-worker"
)

for lg in "${LOG_GROUPS[@]}"; do
  aws logs create-log-group --log-group-name "$lg" --region "$REGION" 2>/dev/null || true
  aws logs put-retention-policy \
    --log-group-name "$lg" \
    --retention-in-days "$RETENTION_DAYS" \
    --region "$REGION"
  echo "✅ Log group: $lg (retention: ${RETENTION_DAYS}d)"
done

# ── 2. Create Metric Filters ────────────────────────────────────────────────
# Filter: API errors  (level=error in JSON logs)
aws logs put-metric-filter \
  --log-group-name "/orderflow/api" \
  --filter-name "APIErrorCount" \
  --filter-pattern '{ $.level = "error" }' \
  --metric-transformations \
    metricName=APIErrorCount,metricNamespace=$NAMESPACE,metricValue=1,defaultValue=0 \
  --region "$REGION"
echo "✅ Metric filter: APIErrorCount"

# Filter: Order created
aws logs put-metric-filter \
  --log-group-name "/orderflow/api" \
  --filter-name "OrderCreatedCount" \
  --filter-pattern '{ $.message = "Order created" }' \
  --metric-transformations \
    metricName=OrderCreatedCount,metricNamespace=$NAMESPACE,metricValue=1,defaultValue=0 \
  --region "$REGION"
echo "✅ Metric filter: OrderCreatedCount"

# Filter: Order completed
aws logs put-metric-filter \
  --log-group-name "/orderflow/outbound-worker" \
  --filter-name "OrderCompletedCount" \
  --filter-pattern '{ $.message = "Order notification sent" }' \
  --metric-transformations \
    metricName=OrderCompletedCount,metricNamespace=$NAMESPACE,metricValue=1,defaultValue=0 \
  --region "$REGION"
echo "✅ Metric filter: OrderCompletedCount"

# Filter: Inbound worker errors
aws logs put-metric-filter \
  --log-group-name "/orderflow/inbound-worker" \
  --filter-name "InboundWorkerErrors" \
  --filter-pattern '{ $.level = "error" }' \
  --metric-transformations \
    metricName=InboundWorkerErrors,metricNamespace=$NAMESPACE,metricValue=1,defaultValue=0 \
  --region "$REGION"
echo "✅ Metric filter: InboundWorkerErrors"

# Filter: Stuck messages reclaimed (XAUTOCLAIM)
aws logs put-metric-filter \
  --log-group-name "/orderflow/inbound-worker" \
  --filter-name "StuckMessagesReclaimed" \
  --filter-pattern '{ $.message = "Reclaiming stuck messages" }' \
  --metric-transformations \
    metricName=StuckMessagesReclaimed,metricNamespace=$NAMESPACE,metricValue=1,defaultValue=0 \
  --region "$REGION"
echo "✅ Metric filter: StuckMessagesReclaimed"

# ── 3. SNS Topic for Alerts ─────────────────────────────────────────────────
SNS_ARN=$(aws sns create-topic \
  --name orderflow-alerts \
  --region "$REGION" \
  --query 'TopicArn' \
  --output text)
echo "✅ SNS topic: $SNS_ARN"

aws sns subscribe \
  --topic-arn "$SNS_ARN" \
  --protocol email \
  --notification-endpoint "$ALERT_EMAIL" \
  --region "$REGION" > /dev/null
echo "📧 Subscription email sent to $ALERT_EMAIL — confirm it!"

# ── 4. CloudWatch Alarms ─────────────────────────────────────────────────────
create_alarm() {
  local name=$1 metric=$2 threshold=$3 period=$4 eval_periods=$5 comparison=$6
  aws cloudwatch put-metric-alarm \
    --alarm-name "$name" \
    --alarm-description "$name" \
    --metric-name "$metric" \
    --namespace "$NAMESPACE" \
    --period "$period" \
    --evaluation-periods "$eval_periods" \
    --threshold "$threshold" \
    --comparison-operator "$comparison" \
    --statistic Sum \
    --treat-missing-data notBreaching \
    --alarm-actions "$SNS_ARN" \
    --region "$REGION"
  echo "🔔 Alarm: $name (threshold: $threshold)"
}

# Alarm: API errors > 10 in 5 min
create_alarm "OrderFlow-APIErrors-High"         "APIErrorCount"          10   300  1 "GreaterThanThreshold"
# Alarm: Inbound worker errors > 5 in 5 min
create_alarm "OrderFlow-InboundWorker-Errors"   "InboundWorkerErrors"    5    300  1 "GreaterThanThreshold"
# Alarm: Stuck messages being reclaimed (sign of worker struggling)
create_alarm "OrderFlow-StuckMessages"          "StuckMessagesReclaimed" 3    300  2 "GreaterThanThreshold"
# Alarm: Timed out orders > 0 (custom metric published by Lambda)
create_alarm "OrderFlow-TimedOutOrders"         "TimedOutOrders"         0    300  1 "GreaterThanThreshold"

# EC2 CPU Alarm (uses AWS namespace)
aws cloudwatch put-metric-alarm \
  --alarm-name "OrderFlow-EC2-CPU-High" \
  --alarm-description "EC2 CPU utilization high" \
  --metric-name CPUUtilization \
  --namespace AWS/EC2 \
  --period 300 \
  --evaluation-periods 2 \
  --threshold 80 \
  --comparison-operator GreaterThanThreshold \
  --statistic Average \
  --treat-missing-data missing \
  --alarm-actions "$SNS_ARN" \
  --region "$REGION"
echo "🔔 Alarm: EC2-CPU-High (threshold: 80%)"

# Lambda errors alarm
aws cloudwatch put-metric-alarm \
  --alarm-name "OrderFlow-Lambda-Errors" \
  --alarm-description "Lambda function errors" \
  --metric-name Errors \
  --namespace AWS/Lambda \
  --dimensions Name=FunctionName,Value=order-timeout-checker \
  --period 300 \
  --evaluation-periods 1 \
  --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold \
  --statistic Sum \
  --treat-missing-data notBreaching \
  --alarm-actions "$SNS_ARN" \
  --region "$REGION"
echo "🔔 Alarm: Lambda-Errors"

# ── 5. CloudWatch Dashboard ─────────────────────────────────────────────────
DASHBOARD_BODY=$(cat << 'DASHBOARD'
{
  "widgets": [
    {
      "type": "metric",
      "properties": {
        "title": "Order Throughput",
        "metrics": [
          ["OrderFlow", "OrderCreatedCount", { "label": "Created", "color": "#4f9cf9" }],
          ["OrderFlow", "OrderCompletedCount", { "label": "Completed", "color": "#68d391" }]
        ],
        "period": 60, "stat": "Sum", "view": "timeSeries"
      },
      "width": 12, "height": 6
    },
    {
      "type": "metric",
      "properties": {
        "title": "Error Rates",
        "metrics": [
          ["OrderFlow", "APIErrorCount", { "label": "API Errors", "color": "#fc8181" }],
          ["OrderFlow", "InboundWorkerErrors", { "label": "Worker Errors", "color": "#f6ad55" }],
          ["OrderFlow", "TimedOutOrders", { "label": "Timed Out", "color": "#d69e2e" }]
        ],
        "period": 60, "stat": "Sum", "view": "timeSeries"
      },
      "width": 12, "height": 6
    },
    {
      "type": "metric",
      "properties": {
        "title": "Lambda: order-timeout-checker",
        "metrics": [
          ["AWS/Lambda", "Invocations", { "Dimensions": [{"Name":"FunctionName","Value":"order-timeout-checker"}] }],
          ["AWS/Lambda", "Errors",      { "Dimensions": [{"Name":"FunctionName","Value":"order-timeout-checker"}], "color": "#fc8181" }],
          ["AWS/Lambda", "Duration",    { "Dimensions": [{"Name":"FunctionName","Value":"order-timeout-checker"}], "stat": "Average" }]
        ],
        "period": 300, "stat": "Sum", "view": "timeSeries"
      },
      "width": 12, "height": 6
    },
    {
      "type": "metric",
      "properties": {
        "title": "Stream Health (Stuck Messages Reclaimed)",
        "metrics": [
          ["OrderFlow", "StuckMessagesReclaimed", { "label": "Stuck Reclaimed", "color": "#f6ad55" }]
        ],
        "period": 300, "stat": "Sum", "view": "timeSeries"
      },
      "width": 12, "height": 6
    }
  ]
}
DASHBOARD
)

aws cloudwatch put-dashboard \
  --dashboard-name "OrderFlow" \
  --dashboard-body "$DASHBOARD_BODY" \
  --region "$REGION"
echo "✅ Dashboard: OrderFlow"

echo ""
echo "=== CloudWatch Setup Complete ==="
echo "Dashboard: https://$REGION.console.aws.amazon.com/cloudwatch/home?region=$REGION#dashboards:name=OrderFlow"
echo "Confirm SNS subscription email before alarms can notify you!"
