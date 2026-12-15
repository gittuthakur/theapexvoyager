# WhatsApp AI enquiry assistant

## What this branch adds

- Meta WhatsApp Cloud API webhook at \`/api/webhooks/whatsapp\` with GET verification and HMAC SHA-256 request-signature validation.
- Incoming customer chats are recorded as \`WHATSAPP_CHAT\` leads in the existing CRM (source \`whatsapp\`); existing leads are not rewritten or merged.
- WhatsApp has its own `WHATSAPP_AI_MODE` feature flag, so enabling WhatsApp AI does not switch on the homepage/journey-page AI widget. It reuses the existing OpenAI configuration and MongoDB daily usage counter. It asks for destination, month, trip length, travellers and indicative budget, then only lists published Journeys returned from MongoDB.
- WhatsApp package messages omit all prices and inclusions. After a customer chooses an offered package, the CRM lead is marked QUALIFIED and the bot hands off for manual availability/quotation.
- Two text reminders are eligible at about 2 hours and 8 hours after the latest customer message. They are sent only while the 24-hour customer-service window remains open. There is no template-based messaging outside that window.
- STOP / UNSUBSCRIBE / CANCEL / END / QUIT / PAUSE disables further automated follow-ups for that customer. START / RESUME opts the conversation back in.
- Incoming Meta message IDs are deduplicated. Reminder claims are atomic to prevent concurrent scheduler runs sending the same reminder.

## Required Vercel environment variables

Set these as server-side variables on the Vercel project. Start with Preview variables scoped to `feat/whatsapp-ai-assistant`; use a test phone number and a temporary token there. Do not add the real business number or enable Production until Preview passes:

- \`WHATSAPP_META_APP_SECRET\`: WhatsApp Meta App Secret used to validate the webhook signature. If both integrations use the same Meta App, the existing \`META_APP_SECRET\` can be reused as a fallback.
- \`WHATSAPP_CLOUD_API_TOKEN\`: permanent system-user access token with WhatsApp messaging permission.
- \`WHATSAPP_PHONE_NUMBER_ID\`: Phone Number ID shown in WhatsApp API setup (not the public display phone number).
- \`WHATSAPP_BUSINESS_ACCOUNT_ID\`: WABA ID that owns the configured Phone Number ID.
- \`WHATSAPP_META_APP_ID\`: Meta App ID whose subscription is required on that WABA.
- \`WHATSAPP_DIAGNOSTIC_SECRET\`: temporary Sensitive bearer secret for the Preview-only WABA diagnostic endpoint; remove after delivery is verified.
- \`WHATSAPP_WEBHOOK_VERIFY_TOKEN\`: a long random value you create and also enter in the Meta webhook configuration.
- \`WHATSAPP_AUTOREPLY_ENABLED=false\` until end-to-end verification is complete; then set to exact string \`true\`.
- \`WHATSAPP_GRAPH_API_VERSION=v27.0\`, unless Meta's app setup requires another currently supported version.
- Existing \`CRON_SECRET\`, \`MONGODB_URI\`, \`OPENAI_API_KEY\`, and \`AI_ASSISTANT_DAILY_REQUEST_LIMIT\`. WhatsApp uses \`WHATSAPP_AI_MODE=on\` to enable only the WhatsApp assistant; the MongoDB daily request counter is shared if the website assistant is also enabled.

Do not paste tokens, app secrets, webhook verify tokens or customer phone numbers into GitHub, chat, or browser code.

## Meta webhook setup after production deployment

1. In the Meta developer app, add/configure WhatsApp and select the correct WhatsApp Business Account and phone number.
2. Set Callback URL to \`https://www.theapexvoyager.in/api/webhooks/whatsapp\`.
3. Set Verify Token to the exact value of \`WHATSAPP_WEBHOOK_VERIFY_TOKEN\`.
4. Subscribe the WhatsApp Business Account to the \`messages\` webhook field in the Meta App dashboard.
5. Separately subscribe the exact Meta App to the WABA using \`POST https://graph.facebook.com/{version}/{WABA-ID}/subscribed_apps\` with a system-user token that has \`whatsapp_business_management\`. Confirm the CRM App ID appears in \`GET /{WABA-ID}/subscribed_apps\`; another app on that list does not count.
6. Send a test message from a personal WhatsApp account and confirm the webhook is received, one WhatsApp-sourced lead is visible in the CRM, and the bot replies once.
7. Only after test reply, package-selection handoff, STOP and reminder checks pass, set \`WHATSAPP_AUTOREPLY_ENABLED=true\` for Production.

## Message and follow-up boundaries

- The bot never shares a quote, price, discount, supplier rate, availability promise, booking confirmation or payment confirmation.
- It does not send follow-up templates outside the 24-hour service window. If the window has expired, the conversation stays in CRM for a human to resume when the customer messages again or when an approved template is configured separately.
- Vercel Hobby schedules have a 15-minute jitter window. A 2-hour / 8-hour reminder can therefore arrive up to about 15 minutes after its target time; this is not an exact minute-level scheduler.
- The follow-up schedule calls \`/api/cron/whatsapp-followups\` every 15 minutes in Asia/Kolkata and is protected by \`CRON_SECRET\`.

## Not included in this phase

- Owner notification to a separate WhatsApp number.
- Approved message templates for out-of-window re-engagement.
- Automated customer quotations, payments, supplier confirmation or booking creation.
- Meta Business verification / phone-number migration / permanent-token setup; those depend on access in the Meta account.
