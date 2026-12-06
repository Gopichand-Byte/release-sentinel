#!/usr/bin/env bash
# Send one deploy event by hand, useful while recording the demo.
# Usage: WEBTRIGGER_URL=... SENTINEL_TOKEN=... ./scripts/send-deploy.sh payments-api v2.4.1 successful
set -euo pipefail
SERVICE=${1:?service}; VERSION=${2:?version}; STATUS=${3:-successful}; ENVIRONMENT=${4:-production}
curl -fsS -X POST "$WEBTRIGGER_URL" \
  -H "Content-Type: application/json" \
  -H "X-Sentinel-Token: $SENTINEL_TOKEN" \
  --data "{\"service\":\"$SERVICE\",\"version\":\"$VERSION\",\"status\":\"$STATUS\",\"environment\":\"$ENVIRONMENT\",\"rollback\":\"argocd app rollback $SERVICE\"}"
echo
