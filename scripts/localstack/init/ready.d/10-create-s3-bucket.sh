#!/usr/bin/env bash
set -euo pipefail

BUCKET_NAME="${S3_BUCKET_NAME:-researchx-dev-documents}"
AWS_REGION="${AWS_REGION:-us-east-1}"
S3_CORS_ALLOWED_ORIGINS="${S3_CORS_ALLOWED_ORIGINS:-${FRONTEND_URL:-http://localhost:5173}}"

echo "[localstack-init] Ensuring S3 bucket '${BUCKET_NAME}' exists in region '${AWS_REGION}'..."

if awslocal s3api head-bucket --bucket "${BUCKET_NAME}" >/dev/null 2>&1; then
  echo "[localstack-init] Bucket '${BUCKET_NAME}' already exists."
else
  if [ "${AWS_REGION}" = "us-east-1" ]; then
    awslocal s3api create-bucket --bucket "${BUCKET_NAME}" >/dev/null
  else
    awslocal s3api create-bucket \
      --bucket "${BUCKET_NAME}" \
      --create-bucket-configuration "LocationConstraint=${AWS_REGION}" >/dev/null
  fi

  echo "[localstack-init] Created bucket '${BUCKET_NAME}'."
fi

echo "[localstack-init] Applying S3 CORS for origins: ${S3_CORS_ALLOWED_ORIGINS}"

CORS_CONFIG="$(S3_CORS_ALLOWED_ORIGINS="${S3_CORS_ALLOWED_ORIGINS}" python3 - <<'PY'
import json
import os

origins = [
    origin.strip()
    for origin in os.environ["S3_CORS_ALLOWED_ORIGINS"].split(",")
    if origin.strip()
]

if not origins:
    origins = ["http://localhost:5173"]

print(json.dumps({
    "CORSRules": [
        {
            "AllowedOrigins": origins,
            "AllowedMethods": ["POST", "GET", "HEAD"],
            "AllowedHeaders": ["*"],
            "ExposeHeaders": ["ETag", "x-amz-request-id", "x-amz-id-2"],
            "MaxAgeSeconds": 3000,
        }
    ]
}))
PY
)"

awslocal s3api put-bucket-cors \
  --bucket "${BUCKET_NAME}" \
  --cors-configuration "${CORS_CONFIG}" >/dev/null

echo "[localstack-init] Applied S3 CORS for '${BUCKET_NAME}'."
