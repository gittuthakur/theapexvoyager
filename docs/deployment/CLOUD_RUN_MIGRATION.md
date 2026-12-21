# Cloud Run migration plan — The Apex Voyager India

## Status

This branch prepares an isolated Cloud Run preview. It does **not** deploy a Google Cloud resource, move production traffic, change DNS, or disable the existing Vercel project.

- Application: Next.js 16 / Node.js 24 / MongoDB Atlas
- Proposed region: `asia-south1` (Mumbai)
- Preview service name: `apex-voyager-preview`
- Preview instances: minimum 0, maximum 1
- Preview database: a restricted, read-only catalogue database
- Production domain: remains unchanged until preview and production cutover are separately approved

## Important cost warning

Google Cloud Run has a request-based Free Tier allowance of 2 million requests, 180,000 vCPU-seconds and 360,000 GiB-seconds per billing account and month. The 1 GiB free outbound internet-transfer allowance is for North America; it does **not** cover traffic served from India. Mumbai is a Tier 1 Cloud Run region, but outbound data transfer to visitors in India can still be billable.

Google Cloud requires a billing account even to use its Free Tier. Free Tier is not a hard spend cap. A budget alert notifies you; it does not stop charges automatically.

Other services used here can also have costs outside their free allowances, including Artifact Registry image storage, Secret Manager, internet egress, and Cloud Scheduler if the billing account already has more than three jobs. Cloud Scheduler provides three free jobs per billing account; additional jobs are billed per job per month.

**Do not enable billing or deploy until you have reviewed the estimate and explicitly accepted the possible charges.** This repository workflow does not enable billing, create a project, or create cloud resources by itself.

## What has been prepared in this branch

1. Next.js standalone output and a non-root Node 24 Docker runtime.
2. A single scheduler dispatcher that preserves the previous schedules:
   - WhatsApp follow-up check every 30 minutes.
   - Stays refresh at 08:30 Asia/Kolkata (03:00 UTC).
   - Lead analysis at 10:00 Asia/Kolkata (04:30 UTC).
   - Agent team snapshot at 10:30 Asia/Kolkata (05:00 UTC).
3. Tests for the dispatcher and read-only preview guard.
4. Preview-only middleware behaviour:
   - All API mutation methods are refused with 503.
   - The scheduler endpoint is the only POST exception and has its own bearer-secret check.
   - Preview responses receive `X-Robots-Tag: noindex`.
   - Google Places, assistant, WhatsApp auto-replies, booking creation, and HBX are switched off.
5. A GitHub Actions preview deployment workflow. It is gated and does not run a deployment on ordinary pushes unless the repository variable `ENABLE_CLOUD_RUN_PREVIEW=true` is explicitly set. A manual deployment also requires selecting `DEPLOY_PREVIEW`.

## Data protection for the preview database

Do **not** point a publicly accessible preview service at the production read/write MongoDB URI.

Create a separate staging database containing only the public catalogue data required to render the website: published destinations, regions, journeys, public stays, tours, experiences, transport catalogue and travel-expert profiles. Exclude leads, WhatsApp conversations, customer messages, booking/payment records, admin users, access tokens and other personal or confidential data.

Create a MongoDB user with read-only access to that staging database. Store its URI in Google Secret Manager as `MONGODB_URI_BUILD`. The preview build and runtime use this same read-only URI. In preview, Mongoose automatic index creation is disabled; index creation and migrations remain explicit operations.

If a clean, read-only catalogue database is not available, stop here. Do not use the production write-capable URI as a shortcut.

## One-time Google Cloud setup (owner action)

Use an existing Google Cloud project if one is already available. If creating one, choose a unique project ID yourself; project IDs cannot be guessed or safely created on your behalf. Link a billing account only after reviewing the cost warning above.

Enable these APIs in the selected project:

- Cloud Run
- Artifact Registry
- Secret Manager
- IAM Credentials API
- Security Token Service API
- Cloud Scheduler (only when the scheduled jobs are migrated)

Choose region `asia-south1` (Mumbai) for Cloud Run and Artifact Registry. Create a Docker Artifact Registry repository, for example `apex-voyager`. The GitHub workflow verifies that this repository exists; it does not create it.

Create the Secret Manager secret `MONGODB_URI_BUILD` containing the restricted, read-only staging URI. Do not put the URI in GitHub source files or Actions variables.

## GitHub Actions authentication (recommended: Workload Identity Federation)

Do not create a long-lived service-account JSON key. Configure Workload Identity Federation for GitHub Actions and restrict the provider's attribute condition to:

- Repository: `gittuthakur/theapexvoyager`
- Branch: `infra/cloud-run-preview`
- GitHub Actions workflow identity for this repository

Create a dedicated deploy service account and grant only the roles needed to:
- push images to the one Artifact Registry repository;
- deploy/update the one Cloud Run preview service;
- read the one Secret Manager secret `MONGODB_URI_BUILD);
- act as the dedicated Cloud Run runtime service account.

The Cloud Run runtime service account also needs access only to `MONGODB_URI_BUILD). Keep deploy and runtime identities separate.

## GitHub repository configuration

Add these Actions variables:

| Variable | Value |
| --- | --- |
| `GCP_PROJECT_ID` | Your selected Google Cloud project ID |
| `GCP_REGION` | `asia-south1` |
| `GCP_ARTIFACT_REPOSITORY` | The Artifact Registry repository you created |
| `GCP_RUNTIME_SERVICE_ACCOUNT` | Dedicated runtime service-account email (optional; if blank, the workflow uses the default Compute Engine service account) |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | The public business WhatsApp number |

Add these Actions secrets:

| Secret | Value |
| --- | --- |
| `GCP_WIF_PROVIDER` | Full Workload Identity Provider resource name |
| `GCP_WIF_SERVICE_ACCOUNT` | Dedicated GitHub deploy service-account email |

Keep `ENABLE_CLOUD_RUN_PREVIEW` unset/false initially. Once the cloud project, IAM, registry, and read-only database secret are ready, run the workflow manually from branch `infra/cloud-run-preview` and select `DEPLOY_PREVIEW`.

The preview service is public so that you can review the rendered site, but it has a one-instance cap, scale-to-zero, read-only database access, no third-party production credentials, and write APIs blocked. Do not treat it as a production service.

## Scheduled jobs

The scheduler dispatcher is prepared but no Cloud Scheduler job has been created.

After a **production** Cloud Run service has been tested and configured with its own production database URI and `CRON_SECRET`, create one Cloud Scheduler HTTP job:

- Job ID: `apex-voyager-half-hourly`
- Schedule: `*/30 * * * *`
- Time zone: `Asia/Kolkata`
- Method: `POST`
- URL: `https://<production-cloud-run-service>/api/cron/cloud-run-scheduler`
- Header: `Authorization: Bearer <CRON_SECRET>`

The dispatcher checks `X-CloudScheduler-ScheduleTime` and calls the correct existing job handler. Cloud Scheduler delivers at least once, so the existing database locks/claims in the individual jobs remain important.

Do not point the production scheduler at the read-only preview service. Do not run scheduled stays refresh against the preview database.

## Production cutover checklist (not performed)

Before switching `theapexvoyager.in` or `www.theapexvoyager.in`:

- Confirm the preview home page, journeys, destinations, region pages, search, mobile layouts and image behaviour.
- Test contact/enquiry capture, CRM authentication and writes in a separate staging database.
- Verify Meta/WhatsApp webhook signatures and callback URLs using the correct production secrets.
- Verify Google Ads conversion events and Meta Pixel.
- Verify Cashfree/manual-payment and supplier-confirmation flows.
- Validate all external provider credentials and feature gates.
- Run the scheduler in staging and verify no duplicate follow-ups.
- Configure request/egress budgets, log retention, alerting and a rollback plan.
- Create a production Cloud Run service with the intended production MongoDB URI and separately reviewed secrets.
- Put Cloudflare in front only after the origin works; cache static assets, not authenticated/admin/API responses.
- Change DNS only after explicit owner approval. Keep Vercel and its DNS records available for rollback until the Cloud Run production site is verified.

## Rollback

Until DNS changes, the current public domain is not affected by the Cloud Run preview. If preview fails, stop using the preview service; no production records have been changed. Once production cutover is eventually performed, preserve the prior DNS records and Vercel project for rollback.
