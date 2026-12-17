# The Apex Voyager India — Canonical Implementation Status

**Last audited:** 17 December 2026 (Asia/Kolkata)  
**Repository:** gittuthakur/theapexvoyager  
**Source of truth:** main  
**Audited main commit:** c360faca26cf4b3439ca71834387833521661fa7  
**Stable Preview branch:** staging (created from the audited main commit)

This is the single operational index for implementation location, current capability, external configuration and remaining work. Update it whenever a feature is merged or a release gate changes. A code path being present does not mean a provider account is connected or a real customer transaction has been verified.

## 1. Repository and branch policy

### Production repository boundary

| Repository | Purpose | Status |
|---|---|---|
| gittuthakur/theapexvoyager | Public website, API routes, website CRM, lead capture, WhatsApp, payment integrations, Owner tools and agent reports | Production code repository. main is the release source. |
| gittuthakur/theapexvoyagerCRM | Separate Waypoint Travel CRM proof-of-concept with synthetic demo agencies/users/leads and local MongoDB | Not the production CRM. Its README says it has no Apex deployment, provider integration, production credentials or customer imports. Do not merge it into the website repository or connect its synthetic database to live data. |

The production-facing CRM is already inside the main website repository under app/internal/leads, app/api/internal/leads, services/leads and related models.

### Target branch model

- main: production source; only reviewed, tested, approved merges.
- staging: stable integration/Preview branch, created from the audited main commit on 17 Dec 2026. Test external integrations here before release.
- wip/hbx: isolated HBX work-in-progress. Keep separate until its 33-file diff has been reviewed and either completed through a PR or explicitly abandoned.
- Feature/fix branches: temporary only. Merge by PR, then delete the branch. Do not keep one permanent branch per feature.

Do not merge wip/hbx wholesale: it is two commits ahead but 151 commits behind main, with 33 changed files. It needs file-by-file review and conflict resolution.

### Branch cleanup audit

**Remote cleanup: COMPLETE (17 Dec 2026).** A live GitHub branch check now returns exactly three branches:
- `main` — Production source.
- `staging` — stable Preview / integration.
- `wip/hbx` — isolated HBX work in progress.

All 74 stale remote feature/fix branch refs from the prior audit have been deleted. There are zero open Pull Requests. Do not recreate old feature branches; continue work from `staging` and use short-lived branches/PRs only when needed.

**Local worktree cleanup: PARTIALLY COMPLETE.** The owner ran the guarded `cleanup-verified-local-worktrees-v2.ps1 -Execute` on the Windows workstation. Its result report records 48 verified merged worktrees removed and 48 corresponding exact local branch refs removed. One removed worktree was nested under `theapexvoyager/.tmp`, so 47 removals were immediate child folders and one was nested. The script explicitly left the main website checkout, `wip/hbx`, dirty/local-data/unmerged worktrees and the separate `travel-crm-saas` repository untouched.

The pre-cleanup readiness report categorized the remaining website worktrees as:
- 13 entries with uncommitted changes (including the main website checkout and two nested attribution worktrees).
- 2 clean worktrees retained because they contain local `.env.local` data.
- 3 clean worktrees retained because their commits are not ancestors of `origin/main`.
- 1 isolated `wip/hbx` worktree.

The separate CRM SaaS repository and its `crm-unified-lead-foundation` worktree were not part of the website cleanup and remain separate. Do not delete any retained worktree or local data until its unique changes have been reviewed, backed up, and either merged or deliberately archived.

The cleanup result is recorded locally in `worktree-cleanup-results.csv`; the readiness inventory is `worktree-readiness.csv`. These workstation reports are not committed and may contain local paths.
## 2. Architecture map

| Area | Main implementation locations |
|---|---|
| Public website / Next.js | app/, components/, config/, public/ |
| MongoDB models and DB utilities | models/, lib/mongodb.ts, lib/ensureIndexes.ts |
| Core lead CRM and lead capture | app/internal/leads/, app/api/internal/leads/, services/leads/, models/Lead.ts |
| WhatsApp customer messaging | app/api/webhooks/whatsapp/route.ts, app/api/cron/whatsapp-followups/route.ts, services/whatsapp/, lib/whatsappCloud/, models/WhatsAppConversation.ts, models/WhatsAppInboundEvent.ts |
| Meta Lead Ads | app/api/webhooks/meta-leads/route.ts, lib/metaLeads.ts, services/leads/metaLeadIngest.service.ts |
| Google Ads Lead Forms | app/api/webhooks/google-leads/route.ts, lib/googleLeads.ts |
| Google Ads click / lead conversions | app/layout.tsx, lib/googleAds.ts, components/modules/WhatsAppLink.tsx and booking/enquiry CTA components |
| Meta Click-to-WhatsApp attribution | lib/metaWhatsAppReferral.ts, WhatsApp webhook, lead model/service and CRM lead drawer |
| Cashfree sandbox | lib/cashfree/, services/payments/cashfree.service.ts, app/api/internal/payments/cashfree/, app/api/webhooks/cashfree/route.ts, app/internal/payments/cashfree/ |
| Manual payment verification | models/ManualLeadPayment.ts, services/payments/manualLeadPayment.service.ts, app/api/internal/leads/[id]/payments/route.ts, app/internal/leads/LeadManualPayments.tsx |
| Owner agent dashboard / reports | app/internal/agents/, app/api/internal/agents/, app/api/cron/agent-team/route.ts, services/agents/, lib/agents/, models/AgentRun.ts |
| Existing lead-analysis worker | lib/leadAgent/, services/leads/leadAnalysis.service.ts, app/api/cron/lead-analysis/route.ts |
| Feature and operational documentation | docs/ |

## 3. Capability status and release gates

### WhatsApp Cloud messaging

**Code status: implemented in main; live delivery: NOT VERIFIED.**

Current behaviour:
- Signed Meta webhook at /api/webhooks/whatsapp (GET verification and HMAC-SHA256 validation of the raw POST body).
- Creates/updates a canonical website CRM lead and persists WhatsApp conversation history with inbound-message deduplication.
- Uses a deterministic, zero-LLM-cost sales discovery flow. It collects destination, travel month/year and traveller counts, then searches published journeys in MongoDB and offers up to three matching package options.
- Does not invent package price, live supplier availability, discounts, booking confirmation or payment status. Package selection hands the lead to the Owner for supplier confirmation and manual pricing/quotation.
- STOP/UNSUBSCRIBE/CANCEL/END/QUIT/PAUSE opt-out and START/RESUME restart are supported.
- Two reminders (approximately 2h and 8h) are scheduled only inside the active 24-hour customer-service window; follow-up claims are atomic.

Important product distinction: the Production WhatsApp path is the rules-based assistant, not the older OpenAI-dependent feat/whatsapp-ai-sales-agent branch. WHATSAPP_AI_MODE is not required for this rules flow. The separate website AI travel assistant is unaffected.

Required Vercel Production variables:
- WHATSAPP_CLOUD_API_TOKEN
- WHATSAPP_PHONE_NUMBER_ID (numeric provider ID, not the public phone number)
- WHATSAPP_META_APP_SECRET or the existing META_APP_SECRET
- WHATSAPP_WEBHOOK_VERIFY_TOKEN
- WHATSAPP_AUTOREPLY_ENABLED=true — keep false until all tests pass
- MONGODB_URI and CRON_SECRET for DB/follow-up operations

Meta setup:
- Callback: https://www.theapexvoyager.in/api/webhooks/whatsapp
- Verify token must exactly match the Vercel value.
- Subscribe the App to the messages webhook field and the correct WhatsApp Business Account.
- Phone Number ID must match the business number used for Production.

**Still required:** confirm Production credentials are for the business phone (not the test number); complete Meta webhook verification; send a real inbound WhatsApp message; verify CRM lead creation, automated response, published package suggestions, package selection and Owner handoff; test STOP/START and reminder timing. The last documented Preview send test returned HTTP 401. A configured token is not proof of delivery. Do not turn on Production auto-replies before a successful real outbound test.

### Cashfree payments

**Code status: sandbox implementation merged; live collection: deliberately blocked.**

Locations: lib/cashfree/, services/payments/cashfree.service.ts, app/api/webhooks/cashfree/route.ts and app/internal/payments/cashfree/.

Sandbox supports Owner-only order creation against a stored pending-payment booking, hosted checkout, raw-body HMAC webhook validation, server-side payment fetch/reconciliation and idempotent audit records.

Sandbox success does not change the booking's paid/confirmed status and is not revenue. lib/cashfree/config.ts accepts sandbox only; production readiness deliberately returns ready:false and enabled:false.

**Still required:** add Cashfree sandbox App ID/Secret to the stable Preview environment; add required Preview-only booking prerequisites; complete success/failure/abandoned/duplicate/mismatch/reconciliation tests. Before live payments: finish KYC and merchant agreement, approve FULL vs ADVANCE/DEPOSIT and the deposit rule, implement verified booking-state transition and settlement/reconciliation, then conduct a separate Owner-approved production release. Never place sandbox flags or credentials in Production.

### Manual payment recording

**Code status: implemented in the website CRM; human bank verification required.**

Owner-only workflow stores UPI/bank-transfer/cash receipts as PENDING_VERIFICATION; an Owner checks actual bank/cash evidence and marks them VERIFIED or REJECTED. Only verified receipts count toward the agreed lead final amount. It is an operational lead ledger, not a statutory ledger, booking confirmation, refund system or bank API integration.

Locations: models/ManualLeadPayment.ts, services/payments/manualLeadPayment.service.ts, app/api/internal/leads/[id]/payments/route.ts, app/internal/leads/LeadManualPayments.tsx.

### Google Ads

**Code status: click and form conversion code implemented; Ads account validation / paid ROAS: incomplete.**

- Base tag is loaded from app/layout.tsx; identifiers and conversion helpers are in lib/googleAds.ts.
- WhatsApp click conversion fires only on final user-initiated WhatsApp handoff.
- Saved-enquiry conversion fires after successful lead save using a transaction/reference ID.
- Tracking is disabled outside Production.
- Native Google Ads Lead Form receiver: /api/webhooks/google-leads; configured with GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY, retains click/campaign provenance and marks test payloads distinctly.

**Still required:** confirm conversion actions/labels in Google Ads and use Tag Assistant on the Production site; configure and test each Lead Form webhook; connect read-only Google Ads spend reporting; reconcile verified paid bookings to campaigns before reporting cost per paid booking or ROAS.

### Meta Lead Ads and Click-to-WhatsApp

**Code status: webhook ingestion and attribution implemented; account-side live test required.**

- Meta Lead Ads: /api/webhooks/meta-leads, lib/metaLeads.ts, services/leads/metaLeadIngest.service.ts.
- Click-to-WhatsApp referral attribution: lib/metaWhatsAppReferral.ts; persisted on CRM leads and exposed in the lead drawer.

**Still required:** verify Meta App/Page access-token permissions, subscriptions, form/page IDs and real lead delivery. Meta Lead Ads Page tokens and WhatsApp Cloud API tokens are different credentials. Marketing API spend reporting is separate and not complete.

### Quotations and supplier operations

**Code status: quotation builder and supplier/rate data exist; end-to-end automatic quote/supplier confirmation is NOT implemented.**

- The quotation builder / customer-safe PDF and email preparation exists; pricing, discount approval and quote dispatch still require Owner review.
- Supplier records, versioned rate data, availability windows and append-only activity history exist.
- Owner-controlled availability enquiry composition is implemented: the supplier page prepares a destination/service/date-specific WhatsApp or email draft, supports copy/open, and records `inquiry_sent` only after the Owner explicitly confirms the message was sent.
- Quotation Builder links supplier-backed stays and transport lines to their internal supplier records. Supplier cost and availability are server-derived from the cited supplier rate/version and matching date window; a rate alone never means availability is confirmed.
- Both accommodation and transport availability states now appear in the customer-safe preview/PDF and in the WhatsApp/email share summary. Only a supplier confirmation record covering the full date window and carrying a confirmation reference is presented as confirmed. A changed supplier state requires the quotation draft to be saved again before release.
- The composer does not send messages or expose internal net rates/notes/customer PII. Supplier responses and confirmation references are still entered manually by an authenticated Owner.
- Signed supplier response links, automatic dispatch, verified inbound supplier replies and automatic availability confirmation remain unimplemented. Do not mark a service confirmed from a stored estimate or unauthenticated response.

### AI agents and business reporting

**Code status: Owner-only dashboard and deterministic reporting implemented; autonomous agents are NOT deployed.**

- Owner Control Room: /internal/agents.
- Existing Lead Analysis worker evaluates eligible website/Meta leads in deterministic rules mode and writes advisory aiAnalysis; it does not message customers or make bookings.
- Agent Team report aggregates pipeline, follow-ups, quotes, booking/payment and supplier readiness indicators; scheduled route is /api/cron/agent-team.
- Project subagent profiles in .claude/agents/ are developer workflow instructions, not production services or always-on coding agents.

**Still required:** real provider spend and verified-payment integrations for reliable ROAS; build any autonomous communication or coding worker as separately permission-scoped work with tests and Owner approval. Do not describe the seven dashboard roles as seven independent AI daemons.

## 4. Scheduled jobs

The current vercel.json declares:
- /api/cron/refresh-stays — 0 3 * * * UTC.
- /api/cron/lead-analysis — 30 4 * * * UTC.
- /api/cron/agent-team — 0 5 * * * UTC.
- WhatsApp follow-up — every 30 minutes, Asia/Kolkata, POST /api/cron/whatsapp-followups.

Cron endpoints require CRON_SECRET. Verify that the Production value is present and that Vercel Cron delivery appears in runtime logs; a schedule in vercel.json is not proof that a job ran successfully.

## 5. Vercel environment scoping audit

The canonical Vercel project is `theapexvoyager-oc46` (project ID `prj_WRZuKmX07iDO59yUIIUCV52kVx14`), connected to `gittuthakur/theapexvoyager`; the custom domains `www.theapexvoyager.in` and `theapexvoyager.in` are attached to this project. The latest Production deployment from `main` commit `c360faca26cf4b3439ca71834387833521661fa7` is `READY`, and the `staging` Preview deployment for the same commit is also `READY`.

A second Vercel project named `theapexvoyager` (without `-oc46`) is present. It has no Apex custom domain attached and its latest deployment is `ERROR`. Treat it as a historical duplicate: do not add credentials to it or delete it until its dependencies are confirmed.

Environment variables were inspected by metadata only; secret values were not decrypted or displayed. Findings:
- Production WHATSAPP_WEBHOOK_VERIFY_TOKEN exists as a sensitive variable.
- Production WHATSAPP_AUTOREPLY_ENABLED=false is the correct fail-closed state until delivery testing passes.
- Production `WHATSAPP_CLOUD_API_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are absent. The token, test Phone Number ID and WhatsApp-specific App Secret are scoped to Preview branch `staging`; they are not Production business credentials. Do not edit or retarget these test values into Production: create separate Production values for the real business phone.
- Production `META_APP_SECRET` exists for the existing Meta integration, but confirm it belongs to the same Meta App used by WhatsApp before relying on the code's shared-secret fallback. Otherwise add a separate Production `WHATSAPP_META_APP_SECRET`.
- Cashfree sandbox flags are scoped to Preview branch staging; the sandbox client ID/secret were not present in the environment-variable list returned by this audit.
- Cashfree APP_BASE_URL now points at the stable staging Preview branch alias; verify the deployment is Ready before sandbox return/webhook testing.
- A Preview test MONGODB_URI is isolated from the Production database; preserve that isolation.
- Google photo pilot variables are also scoped to staging Preview only and must not be made Production settings.

Do not change a Preview-only test token into a Production token. Add the verified business WhatsApp token, Production Phone Number ID and App Secret to Production separately. In Vercel, a variable with gitBranch must target Preview; remove the branch selector only when creating/editing a genuine environment-wide variable, not by turning test credentials into Production values.

## 5A. Local workstation cleanup status

- 48 of 48 verified clean, merged worktrees were removed by the owner-run guarded PowerShell script; each associated local branch ref was deleted only at its audited exact commit.
- The removal script skipped protected worktrees and did not touch the separate CRM SaaS repository.
- Local workspace is **not yet consolidated to two folders**. Remaining work includes preserving/reviewing uncommitted website worktrees, local-only environment/QA data, three unmerged historical worktrees, the isolated HBX worktree, and the separate CRM SaaS repo/worktree.
- The main website working copy has uncommitted changes and a local `.env.local`; do not overwrite, reset, clean or reclone it.
- The separate CRM repo has local changes and an ignored `.local` database/credentials directory; do not reset, move or delete its folder. The `crm-unified-lead-foundation` worktree points to that separate CRM repository, not the website repository.
- The cleanup is a local workstation operation, not an application-source change. Remote branch count has been independently rechecked as exactly 3: `main`, `staging`, `wip/hbx`.

## 5B. Detailed local workspace inventory

The post-cleanup folder-by-folder inventory is maintained in [docs/LOCAL_WORKSPACE_CLEANUP.md](LOCAL_WORKSPACE_CLEANUP.md). It records all 18 retained website worktrees, the separate CRM worktree, local-only data markers, dirty file counts and the safe handling sequence.

Important local blockers:
- The primary website checkout is still at local commit `7cbb9a2`, has 229 changed/untracked files and a local `.env.local`. GitHub main is at `b8f0fc0`; local main is behind the remote. Do not pull/reset/clean/reclone until those changes are backed up and reconciled.
- The 76-file `integration-worktree`, 29-file `homepage-redesign`, 16-file `search-accuracy-p3`, 8-file CRM UI release, 7-file AI assistant, 76-file integrations and other local diffs have not been merged from the workstation. Their source content is not available from remote GitHub refs after stale branches were removed.
- The private CRM repository root has 9 local changes and ignored `.env.local` / `.local` database state. Its `crm-unified-lead-foundation` worktree contains 10 local changes and belongs only to the CRM repository.
- Exactly two repository roots is the target, not the current local result. Local consolidation remains pending backup and source-level review.

## 5C. Uploaded source-review ZIP findings (17 Dec 2026)

The uploaded ZIP was integrity-checked and found to contain only the primary website checkout and the CRM repository root. It did **not** contain the 18 additional website worktrees or the CRM `crm-unified-lead-foundation` worktree. The capture therefore does not authorize or enable final local consolidation.

The local website checkout snapshot is based on `7cbb9a2`, which is 158 commits behind current `main`. Its 229 working-tree status entries are not 229 ready-to-merge commits. Several captured files already match current main byte-for-byte (including quotation API, supplier service and supplier management route/dashboard files); other local variants are older or differ. Current main's dependency manifest is newer than the local snapshot. Do not apply the old local package manifest/lockfile or wholesale copy the 229 changes over main.

The local homepage composition and HBX/Meta CAPI candidates need a separate source-level rebase and tests. The captured Meta CAPI route is marked internal-only and inert until configured; no provider should be enabled from its presence alone.

The captured CRM root contains nine modified tracked files that differ from current CRM main. Current CRM main already includes the lead sorting feature family. Do not overwrite remote CRM files with the older local root snapshot. The separate CRM child worktree was not in the ZIP.

Three accidentally captured files named `t --porcelain`, `tatus` and `tatus --short` contain Git worktree/status output, not application source. Exclude them from all merges.

No application source from the uploaded ZIP has been merged, pushed or deployed. See [Local Workspace Cleanup](LOCAL_WORKSPACE_CLEANUP.md) for the detailed inventory and safe review order. A revised capture tool must enumerate `git worktree list --porcelain` for both repository roots before the remaining code can be reviewed.

## 6. Verified status at this audit

- GitHub `main` and `staging` are identical at commit `a5868e58a777415c63632da1dcd5c948aa305f2d`; the only long-lived remote branches are `main`, `staging` and `wip/hbx`.
- There are zero open Pull Requests.
- The latest verified Vercel Production deployment is **READY** at commit `6b4c4e9`. The current `a5868e5` and preceding `6b4c4e9` commits only update operational documentation; no application source files changed. A deployment for the newest documentation commit has not been verified.
- The latest `staging` Preview deployment currently listed is at the prior `5021222` commit and is READY; Preview deployment for the current `a5868e5` commit has not been verified. Do not use the older Preview deployment as proof that the newest documentation commit is deployed to Preview.
- GitHub Actions Lead analysis tests workflow run `#499` for commit `a5868e5` was still in progress at the latest check; do not report the test run as passed until its conclusion is successful.
- The latest verified Production build logs for commit `6b4c4e9` show Next.js compilation and TypeScript checks completed and 44 static pages were generated. The deployment reached READY. Build output also emitted a warning that a filesystem scan in `services/pricing/journeyCostingStore.service.ts` causes broad output tracing. This warning predates the workspace-documentation changes and should be reviewed separately for bundle size, without weakening access controls.
- The current documentation-only commits did not modify application source files. No feature code from the uploaded local ZIP was merged, pushed or deployed.
- No real WhatsApp business message, Cashfree live payment, Google Ads spend reconciliation, or supplier confirmation was performed as part of this audit.

## 6A. Final source consolidation decision

The uploaded source-review ZIP was partial: it contained only the website root and the CRM root, not the 18 additional website worktrees or the CRM child worktree. The website root is 158 commits behind current main; several local files already match main exactly, while other local variants are stale or unique. The CRM snapshot also contains older variants of files already developed further on its remote main.

**Decision:** do not merge or overwrite the 229 website working-tree entries or the 9 CRM working-tree entries wholesale. First capture all registered worktrees with the revised read-only worktree-aware capture script, then rebase/review unique diffs in small feature groups and run tests before a PR. Keep the private Git bundles and local data untouched.

## Related implementation notes

- docs/whatsapp-cloud-ai.md
- docs/cashfree-sandbox-payment-gateway.md
- docs/crm-manual-payment-tracking.md
- docs/google-ads-tracking.md
- docs/google-ads-lead-form-webhook.md
- docs/apex-agent-team-charter.md
- docs/agent-team-business-intelligence-v2.md

## 5D. Full worktree capture and code review (17 Dec 2026)

The owner uploaded the full registered-worktree capture. It contains 21 registered worktrees across the two repositories (19 Website, 2 CRM), 191 committed path deltas, 126 working-tree path deltas and 303 safe untracked files. No branches, folders or application source were removed by this capture.

The detailed worktree-by-worktree classification, duplicates, protected local-data markers and merge decisions are in [docs/LOCAL_WORKSPACE_CLEANUP.md](LOCAL_WORKSPACE_CLEANUP.md), Section 8.

Key findings:
- Website main checkout is a stale base with 51 modified tracked paths and 172 untracked files; do not push or merge it wholesale.
- The integration worktree is largely overlapping: 60 paths overlap the main checkout and 30 overlap the HBX worktree.
- Homepage redesign (9 modified + 20 untracked), expert/transport search accuracy P3 (9 modified + 7 untracked), AI web assistant (38 committed changes), Meta CAPI (5 committed changes) and HBX booking/voucher (33 committed changes) are separate review candidates, not production-ready changes.
- Two attribution worktrees share the same base and overlap; CRM UI archive/release also overlap. Choose one reviewed version in each family rather than merging duplicates.
- The separate CRM root has 31 committed path deltas and 9 working changes; its unified-lead-foundation worktree has 68 committed path deltas plus working/untracked files. They belong only to the CRM repository and have not been pushed to it.
- Seven quotation/supplier files from the Website snapshot were byte-for-byte identical to current remote main; two other local variants (`services/quotation/quotation.service.ts` and `app/internal/quotations/QuotationBuilder.tsx`) are older than current main and must not overwrite it.
- No application source from this capture has been merged, pushed or deployed. Only the operational audit documentation has been updated.

**Current code-consolidation state: NOT COMPLETE.** The capture provides source evidence; each candidate still needs rebase/current-source comparison, targeted tests and (where needed) owner approval before a PR. The goal remains two repository roots: Website and the separate CRM SaaS project.

