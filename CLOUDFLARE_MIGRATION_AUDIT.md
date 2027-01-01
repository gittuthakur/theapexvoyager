# Cloudflare migration compatibility audit

Branch: `hosting/cloudflare-migration` (based on `main`).
Scope: isolated preview only. Do not change production DNS, domains, Vercel project settings, production secrets, or production database.

## Current app facts verified from main

- Next.js `^16.5.1`, React/React DOM `19.0.0`.
- App Router application; Mongoose `^9.13.4`, Nodemailer `^10.6.6`.
- `next.config.mjs` sets `output: 'standalone'`, redirects, response headers, and remote image host `images.unsplash.com`.
- Server features include Meta lead webhook with HMAC validation and Graph API calls, multiple authenticated cron route handlers, WhatsApp Cloud API follow-ups, MongoDB/Mongoose, and a Google Places photo proxy using Node-style Buffer plus in-memory throttling/coalescing.
- `vercel.json` defines refresh-stays, lead-analysis, agent-team and WhatsApp follow-up schedules. These need to be recreated as Cloudflare Cron Triggers only after timezone, method, auth, and duplicate-run semantics are verified.

## Compatibility assessment (static audit; runtime tests pending)

### vinext
Cloudflare's current default recommendation for new Next.js-on-Workers migrations. It is beta and reimplements the Next.js API surface on Vite. Run `npx vinext check` before initialization. App Router, Route Handlers, RSC, SSR, Server Actions and middleware are listed as supported; `next/*` is mostly supported and image optimization is partial.

Risks to test in this app:
- Next.js 16.5.1 and React 19.0.0 feature/API parity, including any internal or less common `next/*` imports.
- Mongoose connection lifecycle and TCP connectivity from Workers; the existing `global.mongooseCache`/mongoose.connect pattern must be tested in the Workers isolate.
- Node APIs (`node:crypto`, Buffer) used by Meta signature validation, WhatsApp and Google photo proxy.
- Next image handling and `images.unsplash.com` remote images.
- Route handlers, streaming, redirects/headers, cron auth, webhook HMAC, and runtime environment access.
- `output: 'standalone'` is a Node self-hosting setting; verify vinext behavior and remove/override only within the migration branch if its check/build requires it.

### OpenNext
Cloudflare documents OpenNext as the fallback for existing apps when vinext has a compatibility gap. It wraps standard `next build` output, so it is the more conservative framework path. The Cloudflare adapter supports App Router, Route Handlers, RSC, SSR, SSG, ISR, Server Actions, streaming and middleware. Node.js inside middleware is not supported.

Risks to test:
- `output: 'standalone'` in next.config.mjs versus OpenNext build output.
- Mongoose/MongoDB networking and reuse under Workers' Node.js compatibility runtime.
- Nodemailer SMTP transport and any direct TCP dependencies (must not assume Node server parity).
- Node APIs, Google Places proxy, image optimization, webhook and cron route behavior.
- Cloudflare Worker bundle size and required bindings/cache configuration.

## Decision gate

Do not choose a winner from feature matrices alone. Run the CI workflow on this branch. Compare vinext compatibility report and OpenNext build/Workers preview results. A successful compile is not sufficient: database, webhook, WhatsApp, Google Places, image, booking, CRM and scheduled-task flows need isolated staging credentials and explicit smoke tests. Production cutover remains a separate approval step.

## Preview safety

- Use a separate Worker name and preview URL.
- Use a dedicated non-production MongoDB database and test-only Meta/WhatsApp/Google credentials.
- Do not send real WhatsApp messages or modify real leads/bookings.
- No production DNS or Vercel settings are touched by this branch.
