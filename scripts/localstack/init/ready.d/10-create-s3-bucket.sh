#!/usr/bin/env bash
set -euo pipefail

BUCKET_NAME="${S3_BUCKET_NAME:-researchx-dev-documents}"
AWS_REGION="${AWS_REGION:-us-east-1}"

echo "[localstack-init] Ensuring S3 bucket '${BUCKET_NAME}' exists in region '${AWS_REGION}'..."

if awslocal s3api head-bucket --bucket "${BUCKET_NAME}" >/dev/null 2>&1; then
  echo "[localstack-init] Bucket '${BUCKET_NAME}' already exists."
  exit 0
fi

if [ "${AWS_REGION}" = "us-east-1" ]; then
  awslocal s3api create-bucket --bucket "${BUCKET_NAME}" >/dev/null
else
  awslocal s3api create-bucket \
    --bucket "${BUCKET_NAME}" \
    --create-bucket-configuration "LocationConstraint=${AWS_REGION}" >/dev/null
fi

echo "[localstack-init] Created bucket '${BUCKET_NAME}'."
