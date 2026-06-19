#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# S3 Frontend Deployment — Phase 1
#
# Builds React app and deploys to S3 static website
# Optionally creates CloudFront distribution in front of S3
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
BUCKET_NAME="${S3_BUCKET:-orderflow-frontend-$(date +%s)}"
# Set this to your EC2 public IP or ALB DNS
API_URL="${VITE_API_URL:-http://localhost:4000}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$(cd "$SCRIPT_DIR/../frontend" && pwd)"

echo "=== OrderFlow Frontend S3 Deployment ==="
echo "Bucket:  $BUCKET_NAME"
echo "API URL: $API_URL"
echo "Region:  $REGION"

# ── 1. Build React app ───────────────────────────────────────────────────────
echo ""
echo "Building React app..."
cd "$FRONTEND_DIR"
VITE_API_URL="$API_URL" npm run build
echo "✅ Build complete: dist/"

# ── 2. Create S3 bucket ──────────────────────────────────────────────────────
if ! aws s3 ls "s3://$BUCKET_NAME" 2>/dev/null; then
  if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET_NAME" --region "$REGION"
  else
    aws s3api create-bucket \
      --bucket "$BUCKET_NAME" \
      --region "$REGION" \
      --create-bucket-configuration LocationConstraint="$REGION"
  fi
  echo "✅ S3 bucket created: $BUCKET_NAME"
fi

# Disable Block Public Access (needed for static website hosting)
aws s3api put-public-access-block \
  --bucket "$BUCKET_NAME" \
  --public-access-block-configuration \
    BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false

# Bucket policy — public read
aws s3api put-bucket-policy \
  --bucket "$BUCKET_NAME" \
  --policy '{
    "Version": "2012-10-17",
    "Statement": [{
      "Sid": "PublicReadGetObject",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::'"$BUCKET_NAME"'/*"
    }]
  }'

# Enable static website hosting
aws s3 website "s3://$BUCKET_NAME" \
  --index-document index.html \
  --error-document index.html
echo "✅ Static website hosting enabled"

# ── 3. Deploy files ──────────────────────────────────────────────────────────
echo ""
echo "Uploading to S3..."

# HTML files — no cache (always fresh)
aws s3 sync "$FRONTEND_DIR/dist/" "s3://$BUCKET_NAME/" \
  --delete \
  --exclude "assets/*" \
  --cache-control "no-cache, no-store, must-revalidate" \
  --region "$REGION"

# Assets (JS/CSS/fonts) — cache forever (Vite adds content hash to filenames)
aws s3 sync "$FRONTEND_DIR/dist/assets/" "s3://$BUCKET_NAME/assets/" \
  --cache-control "public, max-age=31536000, immutable" \
  --region "$REGION"

echo "✅ Files uploaded"

WEBSITE_URL="http://$BUCKET_NAME.s3-website-$REGION.amazonaws.com"
echo ""
echo "=== Deployment Complete ==="
echo "Frontend URL: $WEBSITE_URL"
echo ""

# ── 4. Optional CloudFront ───────────────────────────────────────────────────
echo "Create CloudFront distribution? (y/N)"
read -r CREATE_CF
if [ "$CREATE_CF" = "y" ] || [ "$CREATE_CF" = "Y" ]; then
  CF_ARN=$(aws cloudfront create-distribution \
    --distribution-config '{
      "CallerReference": "orderflow-'"$(date +%s)"'",
      "Comment": "OrderFlow Frontend CDN",
      "DefaultCacheBehavior": {
        "ViewerProtocolPolicy": "redirect-to-https",
        "AllowedMethods": {"Quantity": 2, "Items": ["GET","HEAD"]},
        "CachedMethods": {"Quantity": 2, "Items": ["GET","HEAD"]},
        "ForwardedValues": {"QueryString": false, "Cookies": {"Forward": "none"}},
        "MinTTL": 0, "DefaultTTL": 86400, "MaxTTL": 31536000,
        "TargetOriginId": "S3Origin",
        "Compress": true
      },
      "Origins": {"Quantity": 1, "Items": [{
        "Id": "S3Origin",
        "DomainName": "'"$BUCKET_NAME"'.s3.amazonaws.com",
        "S3OriginConfig": {"OriginAccessIdentity": ""}
      }]},
      "CustomErrorResponses": {"Quantity": 1, "Items": [{
        "ErrorCode": 404, "ResponsePagePath": "/index.html",
        "ResponseCode": "200", "ErrorCachingMinTTL": 10
      }]},
      "DefaultRootObject": "index.html",
      "Enabled": true,
      "PriceClass": "PriceClass_100"
    }' \
    --query 'Distribution.DomainName' \
    --output text)
  echo "✅ CloudFront: https://$CF_ARN"
  echo "Note: CloudFront propagation takes ~15 minutes"
fi
