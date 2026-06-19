#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# ECS Full Setup Script — Phase 2
#
# Creates:
#   - ECR repositories
#   - IAM roles (execution + task)
#   - ECS Cluster (Fargate)
#   - ALB + Target Group
#   - ECS Services (api, inbound-worker, outbound-worker)
#   - Auto Scaling for workers
#
# Prerequisites: VPC_ID, SUBNET_IDs, SECURITY_GROUP_IDs set below
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
CLUSTER_NAME="orderflow-cluster"

# ── CONFIGURE THESE ──────────────────────────────────────────────────────────
VPC_ID="${VPC_ID:-vpc-XXXXXXXXX}"
PUBLIC_SUBNET_1="${PUBLIC_SUBNET_1:-subnet-XXXXXXXXX}"
PUBLIC_SUBNET_2="${PUBLIC_SUBNET_2:-subnet-XXXXXXXXX}"
PRIVATE_SUBNET_1="${PRIVATE_SUBNET_1:-subnet-XXXXXXXXX}"
PRIVATE_SUBNET_2="${PRIVATE_SUBNET_2:-subnet-XXXXXXXXX}"
ALB_SG="${ALB_SG:-sg-XXXXXXXXX}"
API_SG="${API_SG:-sg-XXXXXXXXX}"
WORKER_SG="${WORKER_SG:-sg-XXXXXXXXX}"
# ─────────────────────────────────────────────────────────────────────────────

echo "=== OrderFlow ECS Setup ==="
echo "Region: $REGION | Account: $ACCOUNT_ID | Cluster: $CLUSTER_NAME"

# ── 1. ECR Repositories ─────────────────────────────────────────────────────
for repo in orderflow-api orderflow-worker; do
  aws ecr create-repository \
    --repository-name "$repo" \
    --image-scanning-configuration scanOnPush=true \
    --region "$REGION" 2>/dev/null || echo "  Repo $repo already exists"

  # Lifecycle policy — keep only last 5 images
  aws ecr put-lifecycle-policy \
    --repository-name "$repo" \
    --lifecycle-policy-text '{
      "rules": [{
        "rulePriority": 1,
        "description": "Keep last 5 images",
        "selection": {"tagStatus": "any", "countType": "imageCountMoreThan", "countNumber": 5},
        "action": {"type": "expire"}
      }]
    }' \
    --region "$REGION"
  echo "✅ ECR: $repo"
done

ECR_BASE="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"

# ── 2. Build & Push Docker Images ───────────────────────────────────────────
echo ""
echo "--- Building and pushing Docker images ---"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# Login to ECR
aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$ECR_BASE"

# API image
docker build -t orderflow-api "$PROJECT_ROOT/backend" -f "$PROJECT_ROOT/backend/Dockerfile"
docker tag  orderflow-api:latest "$ECR_BASE/orderflow-api:latest"
docker push "$ECR_BASE/orderflow-api:latest"
echo "✅ Pushed: orderflow-api"

# Worker image
docker build -t orderflow-worker "$PROJECT_ROOT/backend" -f "$PROJECT_ROOT/backend/Dockerfile.worker"
docker tag  orderflow-worker:latest "$ECR_BASE/orderflow-worker:latest"
docker push "$ECR_BASE/orderflow-worker:latest"
echo "✅ Pushed: orderflow-worker"

# ── 3. IAM Roles ─────────────────────────────────────────────────────────────
echo ""
echo "--- Creating IAM Roles ---"

# ECS Task Execution Role (pull images, write logs)
EXEC_ROLE_ARN=$(aws iam create-role \
  --role-name ecsTaskExecutionRole \
  --assume-role-policy-document '{
    "Version":"2012-10-17",
    "Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]
  }' \
  --query 'Role.Arn' --output text 2>/dev/null || \
  aws iam get-role --role-name ecsTaskExecutionRole --query 'Role.Arn' --output text)

aws iam attach-role-policy \
  --role-name ecsTaskExecutionRole \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy 2>/dev/null || true

# Allow reading SSM SecureString params
aws iam put-role-policy \
  --role-name ecsTaskExecutionRole \
  --policy-name SSMAccess \
  --policy-document '{
    "Version":"2012-10-17",
    "Statement":[{
      "Effect":"Allow",
      "Action":["ssm:GetParameters","ssm:GetParameter"],
      "Resource":"arn:aws:ssm:'"$REGION"':'"$ACCOUNT_ID"':parameter/orderflow/*"
    }]
  }'
echo "✅ IAM: ecsTaskExecutionRole"

# Task Role (app-level AWS access: EventBridge, CloudWatch)
TASK_ROLE_ARN=$(aws iam create-role \
  --role-name orderflow-task-role \
  --assume-role-policy-document '{
    "Version":"2012-10-17",
    "Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]
  }' \
  --query 'Role.Arn' --output text 2>/dev/null || \
  aws iam get-role --role-name orderflow-task-role --query 'Role.Arn' --output text)

aws iam put-role-policy \
  --role-name orderflow-task-role \
  --policy-name OrderFlowAppPolicy \
  --policy-document '{
    "Version":"2012-10-17",
    "Statement":[
      {"Effect":"Allow","Action":["events:PutEvents"],"Resource":"arn:aws:events:'"$REGION"':'"$ACCOUNT_ID"':event-bus/orderflow-bus"},
      {"Effect":"Allow","Action":["cloudwatch:PutMetricData"],"Resource":"*"},
      {"Effect":"Allow","Action":["logs:CreateLogGroup","logs:CreateLogStream","logs:PutLogEvents"],"Resource":"*"}
    ]
  }'
echo "✅ IAM: orderflow-task-role"

# ── 4. ECS Cluster ───────────────────────────────────────────────────────────
aws ecs create-cluster \
  --cluster-name "$CLUSTER_NAME" \
  --capacity-providers FARGATE FARGATE_SPOT \
  --default-capacity-provider-strategy '[{"capacityProvider":"FARGATE","weight":1}]' \
  --region "$REGION" 2>/dev/null || true
echo "✅ ECS Cluster: $CLUSTER_NAME"

# ── 5. Application Load Balancer ─────────────────────────────────────────────
ALB_ARN=$(aws elbv2 create-load-balancer \
  --name orderflow-alb \
  --subnets "$PUBLIC_SUBNET_1" "$PUBLIC_SUBNET_2" \
  --security-groups "$ALB_SG" \
  --scheme internet-facing \
  --type application \
  --region "$REGION" \
  --query 'LoadBalancers[0].LoadBalancerArn' \
  --output text 2>/dev/null || \
  aws elbv2 describe-load-balancers \
    --names orderflow-alb \
    --query 'LoadBalancers[0].LoadBalancerArn' \
    --output text \
    --region "$REGION")

TG_ARN=$(aws elbv2 create-target-group \
  --name orderflow-api-tg \
  --protocol HTTP \
  --port 4000 \
  --vpc-id "$VPC_ID" \
  --target-type ip \
  --health-check-path "/health" \
  --health-check-interval-seconds 30 \
  --healthy-threshold-count 2 \
  --unhealthy-threshold-count 3 \
  --region "$REGION" \
  --query 'TargetGroups[0].TargetGroupArn' \
  --output text 2>/dev/null || \
  aws elbv2 describe-target-groups \
    --names orderflow-api-tg \
    --query 'TargetGroups[0].TargetGroupArn' \
    --output text \
    --region "$REGION")

aws elbv2 create-listener \
  --load-balancer-arn "$ALB_ARN" \
  --protocol HTTP \
  --port 80 \
  --default-actions "Type=forward,TargetGroupArn=$TG_ARN" \
  --region "$REGION" 2>/dev/null || true

ALB_DNS=$(aws elbv2 describe-load-balancers \
  --load-balancer-arns "$ALB_ARN" \
  --query 'LoadBalancers[0].DNSName' \
  --output text \
  --region "$REGION")

echo "✅ ALB: http://$ALB_DNS"

# ── 6. Replace placeholders in task definitions ──────────────────────────────
TASK_DEF_DIR="$SCRIPT_DIR/../task-definitions"

for td in api inbound-worker outbound-worker; do
  sed \
    -e "s|ACCOUNT_ID|$ACCOUNT_ID|g" \
    -e "s|us-east-1|$REGION|g" \
    "$TASK_DEF_DIR/${td}.json" > "/tmp/orderflow-${td}.json"

  aws ecs register-task-definition \
    --cli-input-json "file:///tmp/orderflow-${td}.json" \
    --region "$REGION" > /dev/null

  echo "✅ Task definition registered: orderflow-${td}"
done

# ── 7. ECS Services ──────────────────────────────────────────────────────────
echo ""
echo "--- Creating ECS Services ---"

# API Service (with ALB)
aws ecs create-service \
  --cluster "$CLUSTER_NAME" \
  --service-name orderflow-api \
  --task-definition orderflow-api \
  --desired-count 2 \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$PRIVATE_SUBNET_1,$PRIVATE_SUBNET_2],securityGroups=[$API_SG],assignPublicIp=DISABLED}" \
  --load-balancers "targetGroupArn=$TG_ARN,containerName=api,containerPort=4000" \
  --health-check-grace-period-seconds 60 \
  --region "$REGION" 2>/dev/null || \
  aws ecs update-service \
    --cluster "$CLUSTER_NAME" \
    --service orderflow-api \
    --task-definition orderflow-api \
    --desired-count 2 \
    --region "$REGION" > /dev/null
echo "✅ ECS Service: orderflow-api (2 tasks, ALB attached)"

# Inbound Worker Service (no ALB)
aws ecs create-service \
  --cluster "$CLUSTER_NAME" \
  --service-name orderflow-inbound-worker \
  --task-definition orderflow-inbound-worker \
  --desired-count 2 \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$PRIVATE_SUBNET_1,$PRIVATE_SUBNET_2],securityGroups=[$WORKER_SG],assignPublicIp=DISABLED}" \
  --region "$REGION" 2>/dev/null || \
  aws ecs update-service \
    --cluster "$CLUSTER_NAME" \
    --service orderflow-inbound-worker \
    --desired-count 2 \
    --region "$REGION" > /dev/null
echo "✅ ECS Service: orderflow-inbound-worker (2 tasks)"

# Outbound Worker Service (no ALB)
aws ecs create-service \
  --cluster "$CLUSTER_NAME" \
  --service-name orderflow-outbound-worker \
  --task-definition orderflow-outbound-worker \
  --desired-count 2 \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$PRIVATE_SUBNET_1,$PRIVATE_SUBNET_2],securityGroups=[$WORKER_SG],assignPublicIp=DISABLED}" \
  --region "$REGION" 2>/dev/null || \
  aws ecs update-service \
    --cluster "$CLUSTER_NAME" \
    --service orderflow-outbound-worker \
    --desired-count 2 \
    --region "$REGION" > /dev/null
echo "✅ ECS Service: orderflow-outbound-worker (2 tasks)"

# ── 8. Auto Scaling for Workers ──────────────────────────────────────────────
echo ""
echo "--- Setting up Auto Scaling for workers ---"

for worker in inbound-worker outbound-worker; do
  # Register scalable target
  aws application-autoscaling register-scalable-target \
    --service-namespace ecs \
    --resource-id "service/$CLUSTER_NAME/orderflow-$worker" \
    --scalable-dimension ecs:service:DesiredCount \
    --min-capacity 1 \
    --max-capacity 8 \
    --region "$REGION"

  # Scale-out: CPU > 70% → add tasks
  aws application-autoscaling put-scaling-policy \
    --service-namespace ecs \
    --resource-id "service/$CLUSTER_NAME/orderflow-$worker" \
    --scalable-dimension ecs:service:DesiredCount \
    --policy-name "orderflow-${worker}-scaleout" \
    --policy-type TargetTrackingScaling \
    --target-tracking-scaling-policy-configuration '{
      "PredefinedMetricSpecification": {"PredefinedMetricType": "ECSServiceAverageCPUUtilization"},
      "TargetValue": 70.0,
      "ScaleOutCooldown": 120,
      "ScaleInCooldown": 300
    }' \
    --region "$REGION" > /dev/null

  echo "✅ Auto Scaling: orderflow-$worker (1–8 tasks, CPU target 70%)"
done

echo ""
echo "=== ECS Setup Complete ==="
echo ""
echo "ALB DNS:  http://$ALB_DNS"
echo "Cluster:  https://$REGION.console.aws.amazon.com/ecs/v2/clusters/$CLUSTER_NAME"
echo ""
echo "Next: Update VITE_API_URL=http://$ALB_DNS and redeploy frontend to S3"
