# Agent Team — Business Intelligence v2

## What runs

The Owner-only Agent Control Room at \`/internal/agents\` coordinates seven specialist roles:

- Agent Manager
- Business Analyst
- Sales & Lead Agent (reuses the separate Apex Lead Analysis worker)
- Growth & Marketing Analyst
- Travel Operations Agent
- Product & UX Analyst
- Developer & QA Planner

Most findings are deterministic, local rules. The existing Lead Agent continues to run independently in its configured mode. This is not seven independent LLM daemons or a set of always-on coding agents.

## Inputs and metric definitions

The team reads aggregate counts only. It does not return customer names, phone/email, messages, quotation payloads, supplier contact data, supplier net rates, margins or profit.

| Metric | Source / definition | Important limitation |
|---|---|---|
| CRM pipeline | Lead counts grouped by status and source | WON is a CRM status, not proof of money received |
| Overdue / due today | Active leads with \`nextFollowUpAt\` before today / within the current IST day | Does not prove that a call or message happened |
| New without first contact | \`NEW\` leads with no \`lastContactedAt\` | Staff must record contact after an actual contact attempt |
| Active without follow-up | Non-terminal leads with no \`nextFollowUpAt\` | Action recommendation only; it does not schedule a date |
| Form completeness | Website \`FORM_SUBMITTED\` and Meta \`META_LEAD_AD\` leads, excluding SPAM | Missing structured fields do not mean a lead is fake; requirements may be in free text |
| Quotation stages | Counts grouped by quotation status | \`converted\` creates a BookingRequest, not proof of payment |
| Linked leads with quotes | Distinct non-null \`Quotation.leadId\` values | Counts linked leads, not quote acceptance |
| Stale open quotations | \`ready_for_review\`, \`shared\` or \`viewed\` quotes not updated for 3+ days | Review validity and customer context before follow-up |
| Booking requests | BookingRequest counts grouped by status and type | \`confirmed\` is not payment confirmation |
| Financial booking records | Booking records grouped by stored payment/fulfilment state | Current app does not independently verify payment callbacks; a \`CAPTURED\` label is not audited revenue |
| Supplier readiness | Existing supplier overview aggregate: active suppliers, rates, expiry, availability | Stored availability is not a live confirmation |

## Daily report

After a production release, Vercel Cron calls \`/api/cron/agent-team\` on the \`0 5 * * *\` UTC schedule. The project is currently on the Hobby plan, where Cron has hour-level timing precision; the expected India-time window is approximately 10:30–11:30 AM IST, not an exact 10:30 start. Preview deployments do not receive production Cron invocations. The endpoint requires the configured \`CRON_SECRET\` in an Authorization Bearer header and fails closed if it is absent. The Owner can also run the team manually from the Control Room.

Each run stores one aggregate report in the \`AgentRun\` collection. It does not backfill or alter existing customer, lead, quotation, booking, supplier or payment records. Existing older reports remain readable in the UI through compatibility defaults.

## Explicitly unavailable until integrated

- **Paid-booking revenue:** The public booking-creation feature is fail-closed behind \`JOURNEY_BOOKING_CREATION_ENABLED\`. It currently creates only a \`PENDING_PAYMENT\` booking; no payment order creation or verified payment webhook updates \`CAPTURED\`.
- **ROAS / cost per paid booking:** Ad-account spend is not integrated into this report and paid bookings are not linked through a verified provider callback.
- **Autonomous customer follow-up:** Sales recommendations do not send WhatsApp, email or make phone calls.
- **Autonomous engineering:** Developer & QA Planner prepares technical tasks; code changes are still made in a reviewed branch/PR and deployed through the approved release path.
- **Supplier confirmation:** Operations recommendations do not contact suppliers or change live rate/availability states.

A payment gateway, verified webhook, refund reconciliation and booking-to-lead attribution require a separate design and owner decisions. In particular, the existing FULL payment mode in booking creation is documented as a provisional schema-compatible placeholder; do not turn it into customer-facing payment policy without explicit FULL-vs-ADVANCE and deposit-rule approval.

## Safety

The API and page are Owner-gated using the existing server-side \`requireAdmin()\` and \`getAdminFromCookies()\` guards. The daily route uses the established cron secret pattern. No new paid AI API, new secret or external communication is introduced by this feature.
