# WhatsApp Cloud conversational travel consultant (grounded generative AI + deterministic business controls)

## Current behaviour

- Meta WhatsApp Cloud webhook: `/api/webhooks/whatsapp`, with GET verification and HMAC SHA-256 request-signature validation.
- Clear travel enquiries create/update a canonical CRM lead with source `whatsapp`.
- Clear customer travel enquiries enter the AI/CRM flow. If an unknown contact sends only a greeting or unclear message, it is held for owner review. The Owner Control Room can mark that contact **Personal** once; that status is stored in MongoDB and suppresses future AI replies, CRM lead creation and scheduled follow-ups for that number. Personal contacts can be unmarked by the owner.
- High-confidence OTP, bank/UPI, delivery and non-travel advertising/promotional messages are acknowledged to Meta but receive no auto-reply, do not create a CRM lead and do not consume model budget.
- Bare greetings and unclear non-travel messages from new/unknown contacts are held in the Owner AI Agent Control Room under **WhatsApp messages for owner review**. They receive no auto-reply and create no CRM lead until the owner approves them as a customer or dismisses them.
- Existing customer contacts may receive a short courtesy reply to greetings, thanks and simple small-talk. These messages never rerun trip discovery, resend old package lists or schedule sales follow-ups. Ambiguous non-customer messages from existing leads are sent to owner review rather than answered using stale conversation context.
- A customer enquiry with explicit travel intent can proceed normally. A personal allowlist entry always overrides content classification.
- On a first-time, clearly identified customer enquiry, the first assistant response includes exactly one thank-you/welcome line. `welcomeMessageSentAt` is persisted after the message is sent, and returning conversations do not receive the welcome again.
- Deterministic business rules remain the source of truth: they collect destination and travel month/year, preserve known adults/children and other details from recent chat history, and search the published Journey catalogue in MongoDB. Published options can be shown before all party details are complete; only the next missing detail is requested before final supplier quotation.
- The budget-limited OpenAI layer is a generative conversational consultant, not only a text rewriter. It receives the active trip's recent chat history (older-trip messages are removed after a destination switch), the latest structured trip facts, curated Apex operating knowledge, the deterministic server-approved fallback and up to three exact published package records. It can answer direct questions about itinerary, inclusions, exclusions, stay options, highlights and travel planning in natural Hindi/Hinglish/English. Package data is supplied without price fields. The response is checked for unapproved URLs, numbers, prices, discounts, false availability and booking/payment claims; if the model is off, over budget, fails or fails the safety checks, the deterministic fallback is sent instead.
- The generative layer is OFF unless `WHATSAPP_AI_MODE=on`, `OPENAI_API_KEY` and `AI_ASSISTANT_DAILY_REQUEST_LIMIT` are present. It uses the OpenAI Responses API with structured JSON output and `store:false`. The default model is GPT-6 Luna (`gpt-6-luna`), configurable with `OPENAI_ASSISTANT_MODEL`; reasoning effort defaults to `none` and can be set with `OPENAI_ASSISTANT_REASONING_EFFORT`. The daily request/token usage is tracked by the shared assistant budget. If disabled, the budget is exhausted or the model fails, the WhatsApp conversation continues with the deterministic fallback.
- The assistant must not pretend to be human. If a customer directly asks whether they are speaking with AI or a person, it answers honestly.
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
- `WHATSAPP_PERSONAL_CONTACTS`: optional bootstrap allowlist for a very small set of known personal numbers. It is not required for normal operation; the owner can mark any ambiguous contact as Personal directly in the Owner Control Room, with no Vercel number list.
- `MONGODB_URI`: connection to the correct database.
- `CRON_SECRET`: protects the follow-up scheduler endpoint.

`WHATSAPP_GRAPH_API_VERSION` is optional; the client uses its safe default when omitted. `WHATSAPP_BUSINESS_ACCOUNT_ID` is needed only by the owner-triggered WABA subscription control in Agent Control Room, not for ordinary inbound webhook processing. In Meta's 2026 WAME interface, the Messaging Account ID retains the legacy WABA ID. `WHATSAPP_META_APP_ID` and `WHATSAPP_DIAGNOSTIC_SECRET` remain for the separate Preview-only diagnostic.

The deterministic customer-response rules do not require OpenAI credentials. To enable generative WhatsApp replies in a specific Vercel environment, add `WHATSAPP_AI_MODE=on`, `OPENAI_API_KEY`, and `AI_ASSISTANT_DAILY_REQUEST_LIMIT` in that same environment. Recommended initial settings are `OPENAI_ASSISTANT_MODEL=gpt-6-luna`, `OPENAI_ASSISTANT_REASONING_EFFORT=none`, `AI_ASSISTANT_DAILY_REQUEST_LIMIT=30`, and `AI_ASSISTANT_DAILY_TOKEN_LIMIT=30000`; adjust limits after monitoring actual usage. The token cap is optional but recommended. The request budget is shared with the assistant usage counter, and the WhatsApp switch remains independent of the website assistant's `AI_ASSISTANT_MODE`.

This is curated prompt-and-retrieval grounding, not model fine-tuning. The model receives the current approved business context and selected published Journey data on each turn. It never receives stored package prices, customer phone numbers, or supplier credentials. Keep all secrets in Vercel sensitive environment variables; never commit them to Git or paste them into chat.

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
