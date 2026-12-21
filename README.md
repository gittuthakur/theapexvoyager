# The Apex Voyager India

Production website, lead CRM, booking enquiry workflows and Owner operations for The Apex Voyager India.

## Source of truth

- Production source: `main`
- Stable integration branch: `staging`
- Isolated HBX work-in-progress: `wip/hbx` (do not merge wholesale; review its diff first)

## Start here

**[Canonical Implementation Status](docs/IMPLEMENTATION_STATUS.md)** — one map of the architecture, feature locations, what is implemented, provider/configuration gates, pending work, branch policy and Vercel environment scoping.

Feature-specific implementation notes live in [docs/](docs/), including WhatsApp Cloud, Cashfree sandbox, Google Ads tracking, Google Ads Lead Forms, manual payment recording and the Agent Team.

- [Cloud Run migration plan](docs/deployment/CLOUD_RUN_MIGRATION.md) — isolated read-only preview setup, cost warnings, scheduled-job migration and production cutover checklist.

## Repository boundary

The operational website CRM is part of this repository under `app/internal/leads`, `app/api/internal/leads`, `services/leads` and related models. The separate `gittuthakur/theapexvoyagerCRM` repository is a synthetic local-only proof-of-concept and is not connected to live Apex customer data.

## Local development

This is a Next.js / TypeScript application. Install dependencies with `npm ci`, then use:

- `npm run dev` — local development
- `npm run test` — Vitest suite
- `npm run lint` — ESLint
- `npm run build` — production build

Use the non-secret `.env.example` as the configuration reference. Never commit real credentials or customer data.

## Local workspace cleanup

See [Local Workspace Cleanup](docs/LOCAL_WORKSPACE_CLEANUP.md) for the verified inventory of remaining worktrees, protected local data, and the safe consolidation plan. Remote branch cleanup and 48 local worktree removals are complete; local consolidation to two repository roots remains subject to backup and source review.
