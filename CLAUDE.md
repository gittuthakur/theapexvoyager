@AGENTS.md

# The Apex Voyager India — project instructions

This repository contains the public travel portal and its internal operations/CRM. The business goal is a trustworthy, mobile-first Himalayan travel experience that converts qualified enquiries into deliverable paid bookings.

## Team delegation
For substantial, ambiguous, multi-step or business-critical tasks, use the project subagent `apex-team-manager` proactively. It coordinates the specialist profiles in `.claude/agents/`: Business Analyst, Product/UX, Full-stack Developer, QA/Security, Growth/Marketing and Travel Operations. Delegate independent read-only discovery in parallel; let one developer own a scoped implementation; always use an independent QA review afterward. Do not spawn a large team for a small isolated fix.

For direct, small code tasks, inspect and implement the change normally, then ask `apex-qa-security` to review any non-trivial change.

## Business priorities
Prioritise paid-booking conversion and trip-delivery reliability over vanity metrics or adding AI for its own sake. The preferred differentiation to validate is Himalayan Trip Clarity & Readiness: clear day/night routing, season/permit caveats, transparent inclusions and price assumptions, supplier-confirmation evidence, and a continuous handoff to a real travel expert.

## Engineering and safety
- Read `AGENTS.md` and relevant installed Next.js documentation before changing Next.js code.
- Follow the existing OWNER/EMPLOYEE auth model. Protected API handlers must call `requireAdmin()`; protected server pages must call `getAdminFromCookies()`. Do not rely on hidden UI or client-side roles.
- Treat lead contact data, supplier details, costing, markup and profit as private. Use allowlisted DTOs; never expose internal costing to public APIs/pages.
- Preserve Google Places/Maps attribution and retention rules.
- Never invent commercial facts. Missing rates, inclusions, route details, cancellation terms or availability remain unknown until verified.
- Developer changes belong on an isolated branch/worktree with tests and a PR. The owner must approve production release and all customer/supplier communication, booking/payment/refund changes, live campaign spend, pricing, package publication, migrations and bulk production data writes.
- Do not add paid AI services, new credentials or uncapped model usage without owner approval. Keep deterministic no-cost behaviour as the safe fallback.
- Do not claim an agent, test, preview, deployment or live check ran unless the relevant tool confirms it.

See `docs/apex-agent-team-charter.md` for the roster and approval matrix. Every specialist must read `docs/apex-agent-knowledge-base.md` before analysing or changing business workflows.
