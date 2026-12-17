# The Apex Voyager India — AI Agent Team Charter

**Version:** 1.1  
**Prepared:** 12 December 2026  
**Status:** Project-level Claude Code subagent profiles prepared; they are not deployed production services.

## Purpose

Build The Apex Voyager into a trusted, mobile-first Himalayan trip-planning and enquiry-to-booking business. Agents must improve the entire customer and operator journey, not add AI features for their own sake.

The team is designed around six specialist roles plus one delivery manager. The existing in-app Apex Lead Agent remains a separate, already implemented CRM triage worker.

## The agent roster

| Agent profile | Mission | Write access |
|---|---|---|
| `apex-team-manager` | Breaks goals into work, delegates specialists, reconciles evidence, sequences delivery and reports risks | Read-only; delegates |
| `apex-business-analyst` | Requirements, acceptance criteria, process maps, prioritised business backlog, KPI definitions | Read-only |
| `apex-product-ux` | Customer journey, usability, mobile accessibility, forms and conversion design | Read-only |
| `apex-fullstack-developer` | Implements scoped, approved code changes in an isolated git worktree | Code edits in worktree only |
| `apex-qa-security` | Independent tests, regression review, security/privacy and release-readiness checks | Read-only |
| `apex-growth-marketing` | SEO, campaign-to-landing alignment, sales funnel and low-cost growth experiments | Read-only |
| `apex-travel-operations` | Itinerary, route/night feasibility, supplier-rate evidence and quote readiness | Read-only |

### Existing in-app Lead Agent

The existing Apex Lead Agent is a separate application worker. Version 2 triages new website, Meta, Google and actual WhatsApp conversation leads, persists analysis to the lead's `aiAnalysis` field, and works in deterministic rules mode without an external AI request. Shared business context lives in `docs/apex-agent-knowledge-base.md` and `lib/leadAgent/knowledge.ts`. It is advisory; it does not send messages, change lead status or priority, or make a booking. The custom project subagents above do not replace it.

## Required delivery workflow

For substantial changes the Team Manager should follow this sequence:

1. **Discover:** BA and the relevant UX, Growth or Travel Operations specialist inspect current code and evidence. Parallel work is limited to independent read-only analysis.
2. **Specify:** BA returns the problem, user story, measurable objective, acceptance criteria, data needs, dependencies and owner decisions. Product UX adds the task flow and accessibility/mobile requirements.
3. **Prioritise:** Manager ranks the work by paid-booking impact, customer trust, travel-delivery risk, operational cost and effort. A recommendation is not an owner approval.
4. **Implement:** Developer works in an isolated worktree/branch and adds focused tests. No agent changes the same files concurrently.
5. **Review:** QA independently inspects the diff and runs safe checks. Fix all Critical/High issues before proposing a release.
6. **Release gate:** The owner reviews the PR/preview and explicitly approves high-impact production actions. The manager reports exactly what passed, what failed, and what was not checked.

Use a small team: do not spawn every specialist for a simple bug fix. Use BA + UX + Growth for funnel work; BA + Travel Operations for package/quotation work; Developer + QA for scoped engineering changes.

## Current repository truths that agents must preserve

- The public site and internal CRM are a single-agency travel business, not a fully multi-tenant SaaS product.
- Production admin authentication uses a server-side OWNER/EMPLOYEE model. Protected handlers must use the established `requireAdmin()` guard; protected server pages must use `getAdminFromCookies()`. Do not infer authorisation from client state.
- Historical project documentation distinguishes the production-safe Lead CRM from internal costing/supplier tools that were development-only at the time those documents were written. Agents must re-check current code before exposing any internal tool in production.
- Journey costing and supplier-rate information is commercially sensitive. Public/customer DTOs must be allowlisted and must not expose supplier costs, markup, profit, internal notes or private supplier information.
- A journey draft is not ready for sale because a title, itinerary or starting price exists. Check commercial readiness: route/gateways, actual nights, hotel, transport, occupancy, meals, pickup/drop, inclusions/exclusions, cancellation applicability, valid price basis, approved image and owner approval.
- Supplier statuses are not interchangeable: estimate, quoted and confirmed are distinct.
- Google Places/Maps image attribution and retention controls are mandatory.
- Current `AGENTS.md` contains Next.js version-specific instructions. Read it and the installed Next.js documentation before code changes.

## Competitive baseline observed on 12 December 2026

This is a desk review of current public positioning, not an independent quality audit of competitor operations:

- [WanderOn](https://wanderon.in/) promotes India/Himalayan destination and group-trip discovery, upcoming community trips, trip captains, on-ground support and transparent inclusions.
- [TravelTriangle](https://traveltriangle.com/) promotes a package-and-preferences enquiry followed by multiple free quotes from travel experts before customisation and booking.
- [Pickyourtrail](https://pickyourtrail.com/itineraries) promotes an itinerary-first journey: choose, customise, price, refine, book and travel, with traveller-controlled changes and real-time price visibility.
- [Thrillophilia](https://www.thrillophilia.com/how-we-operate) describes internally designed itineraries, availability/pricing inputs, customisation, inventory lock-in and one-team accountability for trip delivery. These statements are the company's own published description.

**Implication:** “AI itinerary”, “custom package”, WhatsApp enquiry, ratings and attractive destination cards are not sufficient differentiation by themselves. Competing platforms already market customisation, quote choice, trip support and transparent pricing.

## Recommended positioning to validate

Build a **Himalayan Trip Clarity & Readiness** experience: help a traveller understand not only where to go, but whether a particular trip plan is realistic for their dates, group, pace and budget—and exactly what is and is not included before they submit an enquiry.

Potential product pillars (proposals, not claims of existing functionality):

1. **Trip-fit planning:** guided selection for family/couple/friends/solo/group, travel pace, interests, dates, travellers, pickup city and budget. Collect progressively; do not force a long form at first contact.
2. **Route and night clarity:** show day-by-day route, realistic overnight stops, transfer-heavy days, rest/acclimatisation buffers where relevant, and what needs local confirmation.
3. **Transparent package comparison:** compare comfort/budget/experience variants using actual approved costs; show room sharing, vehicle basis, inclusions, exclusions, seasonal/permit conditions and indicative-vs-confirmed status.
4. **Evidence-labelled readiness:** distinguish “planned”, “supplier quoted”, “supplier confirmed”, “weather/permit dependent” and “not included”. Show when facts were last checked; never create false live availability.
5. **Human continuity:** keep the customer's submitted details attached to CRM/WhatsApp handoff so a real travel expert can take over without asking them to repeat everything.
6. **Before/during-trip clarity:** later, once operational confirmations and support workflows are mature, provide one place for confirmed stays, pickup details, contact/escalation and change updates. Do not advertise this until built and staffed.

The advantage should be specialist Himalayan knowledge + transparent commercial detail + accountable human support, not a generic chatbot.

## Highest-value backlog to investigate first

| Priority | Opportunity | Why it matters | First measurable signal |
|---|---|---|---|
| P0 | Instrument the complete sales funnel from valid enquiry → first response → qualified → quote → follow-up → paid booking | Raw lead totals alone do not prove business progress | Funnel completeness and paid-booking rate with verified denominators |
| P0 | Reduce enquiry friction and make CRM follow-up ownership/time visible | Missed or slow follow-up can waste paid lead acquisition | Time to first response; overdue follow-ups; quote rate |
| P0 | Audit the mobile journey from homepage/package to submitted enquiry | A desktop-friendly site can still lose mobile visitors | Mobile form completion rate and error rate |
| P1 | Fix package commercial completeness and route/night correctness before increasing catalogue breadth | Incomplete or unclear offers reduce trust and create delivery risk | Share of published packages passing readiness checks |
| P1 | Create a Trip Clarity/Readiness card and explain uncertain conditions honestly | Himalayan trips have meaningful season, route and permit variability | Enquiry quality and quote acceptance |
| P1 | Build quote revision/approval and supplier-confirmation workflow | Prevents indicative pricing being mistaken for confirmed services | Quote turnaround time, revision count, supplier confirmation coverage |
| P2 | Destination content clusters and intent-led campaigns around the most commercially ready routes | Avoids spending on packages the operator cannot reliably deliver | Cost per qualified enquiry and paid booking by source |

No metric should be reported until its source, event definition, time window and denominator are verified.

## Approval and safety matrix

The following always require explicit owner approval for the exact operation:

- Production merge/release/deployment or rollback.
- Database migration, seed, backfill, bulk edit or destructive write.
- Package publication, price/cost/margin/tax/cancellation change or supplier confirmation.
- Customer or supplier email/WhatsApp/call, campaign publication, audience upload or ad spend.
- Payments, refunds, bookings and financial/account changes.
- New paid AI API, model change, new secret/credential or usage budget.

Read-only source inspection, requirements, test authoring, isolated branch code changes and preview validation may be carried out within the existing approved development workflow.

## How the team is activated

These files define project-scoped Claude Code subagents under `.claude/agents/`. Claude Code loads project subagents from that directory and can delegate work to them in a coding session. The Team Manager profile is instructed to delegate to the specialists.

They are **not** persistent processes, Vercel services, production agents or 24/7 background workers. They only execute when an active Claude Code session spawns them. The existing Apex Lead Agent is the only previously implemented in-app AI worker covered by the codebase. No new paid model usage or production automation is enabled by this charter.
