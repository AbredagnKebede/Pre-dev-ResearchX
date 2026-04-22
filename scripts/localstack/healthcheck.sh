#!/usr/bin/env bash
set -euo pipefail

LOCALSTACK_PORT="${LOCALSTACK_PORT:-4566}"
HEALTH_URL="http://localhost:${LOCALSTACK_PORT}/_localstack/health"

echo "[localstack-health] Checking ${HEALTH_URL}"
curl -fsSL "${HEALTH_URL}"
