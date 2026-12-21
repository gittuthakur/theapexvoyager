#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
: "${GCP_REGION:=asia-south1}"
: "${CLOUD_RUN_SERVICE_URL:?Set CLOUD_RUN_SERVICE_URL to the production Cloud Run URL}"

SERVICE_URL="${CLOUD_RUN_SERVICE_URL%/}"
if [[ ! "$SERVICE_URL" =~ ^https://[a-z0-9-]+-[a-z0-9-]+\.a\.run\.app$ && ! "$SERVICE_URL" =~ ^https://[a-z0-9-]+\.run\.app$ ]]; then
  echo "Refusing a non-Cloud-Run HTTPS service URL." >&2
  exit 1
fi

# Read the secret from Secret Manager without printing it or placing it in shell history.
CRON_SECRET="$(gcloud secrets versions access latest --secret=CRON_SECRET --project="$GCP_PROJECT_ID")"
if [[ -z "$CRON_SECRET" || "${#CRON_SECRET}" -lt 32 ]]; then
  echo "CRON_SECRET is missing or too short; refusing to create the scheduler job." >&2
  exit 1
fi

JOB_ID="apex-voyager-half-hourly"
URI="$SERVICE_URL/api/cron/cloud-run-scheduler"
COMMON_ARGS=(
  --project="$GCP_PROJECT_ID"
  --location="$GCP_REGION"
  --schedule="*/30 * * * *"
  --time-zone="Asia/Kolkata"
  --uri="$URI"
  --http-method=POST
  --update-headers="Authorization=Bearer $CRON_SECRET"
  --attempt-deadline=300s
  --max-retry-attempts=0
)

if gcloud scheduler jobs describe "$JOB_ID" --project="$GCP_PROJECT_ID" --location="$GCP_REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$JOB_ID" "${COMMON_ARGS[@]}" --quiet
  echo "Updated Cloud Scheduler job: $JOB_ID"
else
  gcloud scheduler jobs create http "$JOB_ID" "${COMMON_ARGS[@]}" --quiet
  echo "Created Cloud Scheduler job: $JOB_ID"
fi

unset CRON_SECRET
echo "Schedule configured. Verify the job target and next execution in Cloud Scheduler."
