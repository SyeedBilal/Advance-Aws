#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# OrderFlow — EKS Deployment Script (Phase 3)
# 
# This script provisions an EKS cluster, builds and pushes Docker images to ECR,
# and applies the Kubernetes manifests to deploy the complete OrderFlow stack.
# ─────────────────────────────────────────────────────────────────────────────

set -e

# Configuration
export AWS_REGION="us-east-1"
export CLUSTER_NAME="orderflow-cluster"
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

# Repositories
FRONTEND_REPO="orderflow/frontend"
BACKEND_REPO="orderflow/backend"
WORKER_REPO="orderflow/worker"

echo "🚀 Starting EKS Deployment for OrderFlow..."
echo "Region: $AWS_REGION"
echo "Cluster: $CLUSTER_NAME"

# 1. Create EKS Cluster (using eksctl)
echo "--------------------------------------------------------"
echo "🏗️  Provisioning EKS Cluster (This will take ~15-20 minutes)"
echo "--------------------------------------------------------"
if eksctl get cluster --name $CLUSTER_NAME --region $AWS_REGION >/dev/null 2>&1; then
  echo "✅ Cluster $CLUSTER_NAME already exists. Skipping creation."
else
  eksctl create cluster \
    --name $CLUSTER_NAME \
    --region $AWS_REGION \
    --nodegroup-name standard-workers \
    --node-type t3.medium \
    --nodes 2 \
    --nodes-min 1 \
    --nodes-max 3 \
    --managed
  echo "✅ Cluster $CLUSTER_NAME created successfully."
fi

# Update kubeconfig
aws eks update-kubeconfig --region $AWS_REGION --name $CLUSTER_NAME

# 2. Create ECR Repositories
echo "--------------------------------------------------------"
echo "📦 Creating ECR Repositories"
echo "--------------------------------------------------------"
for repo in $FRONTEND_REPO $BACKEND_REPO $WORKER_REPO; do
  aws ecr describe-repositories --repository-names $repo --region $AWS_REGION >/dev/null 2>&1 || \
    aws ecr create-repository --repository-name $repo --region $AWS_REGION >/dev/null
  echo "✅ ECR repository $repo ready."
done

# Authenticate Docker to ECR
echo "🔑 Authenticating Docker to ECR..."
aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $ECR_REGISTRY

# 3. Build & Push Docker Images
echo "--------------------------------------------------------"
echo "🛠️  Building and Pushing Docker Images"
echo "--------------------------------------------------------"
IMAGE_TAG=$(git rev-parse --short HEAD 2>/dev/null || echo "latest")

export FRONTEND_IMAGE_URI="${ECR_REGISTRY}/${FRONTEND_REPO}:${IMAGE_TAG}"
export BACKEND_IMAGE_URI="${ECR_REGISTRY}/${BACKEND_REPO}:${IMAGE_TAG}"
export WORKER_IMAGE_URI="${ECR_REGISTRY}/${WORKER_REPO}:${IMAGE_TAG}"

echo "Building Backend..."
docker build -t $BACKEND_IMAGE_URI ../../backend -f ../../backend/Dockerfile

echo "Building Worker..."
docker build -t $WORKER_IMAGE_URI ../../backend -f ../../backend/Dockerfile.worker

# Wait for ALB URL if we were splitting this up, but here we build frontend with empty VITE_API_URL
# In a real scenario, the VITE_API_URL needs to point to the backend's ingress or LB.
# We'll use a placeholder or relative path if possible, or require a rebuild after ALB is known.
echo "Building Frontend..."
docker build -t $FRONTEND_IMAGE_URI ../../frontend -f ../../frontend/Dockerfile --build-arg VITE_API_URL="/api"

echo "Pushing images to ECR..."
docker push $BACKEND_IMAGE_URI
docker push $WORKER_IMAGE_URI
docker push $FRONTEND_IMAGE_URI

# 4. Apply Kubernetes Manifests
echo "--------------------------------------------------------"
echo "🚢 Applying Kubernetes Manifests"
echo "--------------------------------------------------------"
cd k8s

# Create Namespace
kubectl apply -f namespace.yaml

# Create Configs and Secrets, DB, and Redis
kubectl apply -f configmap-secret.yaml
kubectl apply -f postgres.yaml
kubectl apply -f redis.yaml

echo "⏳ Waiting for PostgreSQL and Redis to be ready..."
kubectl wait --for=condition=ready pod -l app=postgres -n orderflow --timeout=120s
kubectl wait --for=condition=ready pod -l app=redis -n orderflow --timeout=120s

# Substitute Image URIs and apply app manifests
echo "Deploying applications..."
cat backend.yaml | envsubst | kubectl apply -f -
cat workers.yaml | envsubst | kubectl apply -f -
cat frontend.yaml | envsubst | kubectl apply -f -

echo "--------------------------------------------------------"
echo "🎉 Deployment Complete!"
echo "--------------------------------------------------------"
echo "Wait a few minutes for the AWS Load Balancer to provision."
echo "Get the frontend URL by running:"
echo "kubectl get svc frontend -n orderflow -o wide"
echo ""
echo "To view backend logs:"
echo "kubectl logs -l app=backend -n orderflow -f"
echo ""
echo "To view worker logs:"
echo "kubectl logs -l app=inbound-worker -n orderflow -f"
echo "kubectl logs -l app=outbound-worker -n orderflow -f"
echo "--------------------------------------------------------"
