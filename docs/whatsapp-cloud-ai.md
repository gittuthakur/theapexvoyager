# WhatsApp Cloud sales assistant (zero-cost rules mode)

## Current behaviour

- Meta WhatsApp Cloud webhook: `/api/webhooks/whatsapp`, with GET verification and HMAC SHA-256 request-signature validation.
- Incoming conversations create/update a canonical CRM lead with source `whatsapp`.
- The WhatsApp reply path is deterministic and does **not** call OpenAI. It collects destination, travel month/year, number of adults and children; asks only for missing fields; then searches the published Journey catalogue in MongoDB.
- It offers up to three matching published package names, durations and website links. Draft journeys are excluded.
- The bot does not invent price, supplier availability, discounts, confirmed bookings or payment status. After package selection it records the chosen journey and hands the lead to the owner for supplier confirmation and a manual quotation.
- Two follow-up text messages may be sent around 2 hours and 8 hours after the latest customer message, only while the 24-hour customer-service window remains open. STOP/UNSUBSCRIBE/CANCEL/END/QUIT/PAUSE disables future reminders; START/RESUME restarts the conversation.
- Incoming provider message IDs are deduplicated. Follow-up claims are atomic to prevent duplicate sends.

## Required server-side Vercel settings

The following must be present in the environment serving the webhook:

- `WHATSAPP_CLOUD_API_TOKEN`: valid WhatsApp Cloud API token with the required messaging permission.
- `WHATSAPP_BUSINESS_ACCOUNT_ID`: numeric WABA/Messaging Account ID.
- `WHATSAPP_BUSINESS_PHONE_NUMBER`: public business display number in international format (for this Production account, the number shown in Meta Business Settings).
- `WHATSAPP_PHONE_NUMBER_ID`: optional numeric Phone Number ID. If missing or malformed, the server resolves it by matching `WHATSAPP_BUSINESS_PHONE_NUMBER` against the WABA `phone_numbers` list; it fails closed if there is not exactly one match.
- `WHATSAPP_META_APP_SECRET` (or the existing `META_APP_SECRET`): used to validate Meta's webhook signature.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: long random value also entered in the Meta callback configuration.
- `WHATSAPP_AUTOREPLY_ENABLED=true`: the explicit outbound/reply feature switch. Keep false until credentials and the whole test are verified.
- `MONGODB_URI`: connection to the correct database.
- `CRON_SECRET`: protects the follow-up scheduler endpoint.

`WHATSAPP_GRAPH_API_VERSION` is optional; the client uses its safe default when omitted. `WHATSAPP_BUSINESS_ACCOUNT_ID` is needed only by the owner-triggered WABA subscription control in Agent Control Room, not for ordinary inbound webhook processing. In Meta's 2026 WAME interface, the Messaging Account ID retains the legacy WABA ID. `WHATSAPP_META_APP_ID` and `WHATSAPP_DIAGNOSTIC_SECRET` remain for the separate Preview-only diagnostic.

The customer-response rules do not require `OPENAI_API_KEY`, `WHATSAPP_AI_MODE`, or AI token budgets. The website's separate AI assistant remains unaffected.

Never paste tokens, App Secrets, verify tokens or customer phone numbers into chat, GitHub or browser code. Store them directly in Vercel as sensitive environment variables.

## Meta configuration and validation

1. In Meta Developers, configure WhatsApp for the correct business app, account and phone number.
2. Set Callback URL to `https://www.theapexvoyager.in/api/webhooks/whatsapp`.
3. Enter exactly the same value as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
4. Subscribe the app to the `messages` webhook field in Meta Developers.
5. In the Owner Agent Control Room, use **Verify phone and subscribe app to WABA**. It first resolves the numeric Phone Number ID by matching the configured public display number against Meta's WABA `/{WABA-ID}/phone_numbers` list, then calls Meta's `/{WABA-ID}/subscribed_apps` endpoint. It sends no WhatsApp message.
6. Confirm that the resolved number is the Production business number shown in Meta Business Settings.
7. From a personal WhatsApp account, send a test message and verify the webhook, CRM lead, automated response, package options, selection and owner handoff.
8. Verify STOP and follow-up behaviour before enabling the production send switch.

A present token is not proof that Meta accepts it. A real outbound message must return successfully before this integration is called live. The previously tested Preview token returned HTTP 401; replace it with a currently valid WhatsApp Cloud API token before sending further tests.

## Follow-up scheduler

The route `/api/cron/whatsapp-followups` is protected by `CRON_SECRET`. The configured schedule is every 30 minutes in `Asia/Kolkata`. The worker sends only inside the active 24-hour customer-service window and only to non-opted-out conversations.

## Not automated

- Owner pricing, discount approval, quotation approval and payment verification.
- Supplier availability confirmation or supplier payments.
- Out-of-window template re-engagement (requires Meta-approved templates and a separate compliant workflow).
- Meta Business verification, phone-number onboarding and permanent system-user token creation (these require owner access to Meta).
