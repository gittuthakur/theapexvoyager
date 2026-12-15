# WhatsApp AI Sales Agent — Coexistence rollout

## Current implementation boundary

This integration is opt-in and fail-closed. `WHATSAPP_AI_ENABLED` defaults to off; no outbound WhatsApp message is sent until the Owner explicitly configures Cloud API credentials, completes Meta onboarding, reviews the preview, and enables the flag. Existing production code and the live WhatsApp Business App number are not migrated by this branch.

The site currently uses a click-to-chat link. That is not an API integration.

## Preserve the existing Business App number

Use Meta's official WhatsApp Business App Coexistence onboarding through a supported Solution Partner / Tech Provider Embedded Signup flow. Do not delete the number from the WhatsApp Business App or register it as a normal Cloud API number manually as a shortcut.

Before onboarding, verify that:
- The Meta Business account and WhatsApp Business App number are eligible for Coexistence in the account's country and app version.
- The Embedded Signup provider is authorised for Coexistence and completes the supported Embedded Signup flow.
- Webhooks are subscribed to `messages` and (where enabled for the account) `smb_message_echoes`.
- The number remains usable in the Business App and a test message in both directions is confirmed.

Coexistence availability and onboarding permissions are controlled by Meta and the chosen provider. This repository cannot grant them.

## Vercel environment variables

Set these as server-only variables (never prefix with `NEXT_PUBLIC_`):

| Variable | Purpose |
|---|---|
| `WHATSAPP_AI_ENABLED` | Keep `false` until reviewed and explicitly enabled |
| `WHATSAPP_APP_SECRET` | Meta App Secret used to verify webhook HMAC; optional fallback is `META_APP_SECRET` |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Random webhook verification token chosen by the Owner |
| `WHATSAPP_ACCESS_TOKEN` | System User / Cloud API access token supplied by Meta onboarding |
| `WHATSAPP_PHONE_NUMBER_ID` | Cloud API Phone Number ID, not the public phone number |
| `WHATSAPP_GRAPH_API_VERSION` | Defaults to `v27.0`; use a version supported by Meta at onboarding |
| `WHATSAPP_FOLLOWUP_TEMPLATE_1` | First approved, parameter-free utility/marketing template name (see policy category with provider) |
| `WHATSAPP_FOLLOWUP_TEMPLATE_2` | Second approved, parameter-free template name |
| `WHATSAPP_FOLLOWUP_TEMPLATE_LANGUAGE` | Exact approved language/locale, e.g. `en_US` |

The existing `META_PAGE_ACCESS_TOKEN` is for Lead Ads Graph API and must not be used as a WhatsApp token. OpenAI calls reuse `OPENAI_API_KEY`, `AI_ASSISTANT_MODE=on`, `AI_ASSISTANT_DAILY_REQUEST_LIMIT` and the shared AI usage budget. Do not add a second unbounded AI budget.

## Webhook

Configure `https://www.theapexvoyager.in/api/webhooks/whatsapp` in the Meta App dashboard. Use the exact verify token configured in Vercel and subscribe the WhatsApp Business Account to the required message fields. The endpoint checks the Meta HMAC signature over the raw request body and does not log tokens or message payloads.

The parser records customer text messages and Business App message echoes. Status updates and unsupported media are not sent to the model. The Business App echo is a handoff signal: the conversation changes to `HUMAN` and AI replies/follow-ups are paused.

## Replies and safety rules

- Customer inbound messages open the 24-hour customer-service window. Free-form AI messages are sent only while that window is open.
- Outside that window, automated reminders use only the exact Meta-approved templates configured above. A missing template or language setting disables reminder sends.
- The first response asks permission for up to two enquiry follow-ups using distinct commands: `FOLLOWUP YES` opts the customer in and `FOLLOWUP NO` declines. This keeps a plain `YES` available for confirming a single recommended package. `STOP`, `UNSUBSCRIBE`, `BAND` and supported Hindi opt-out phrases always cancel reminders.
- The first reminder is scheduled 24 hours after the customer's latest message; the second is scheduled 48 hours after the latest message once the first reminder has been sent. Every new customer message resets the waiting period. The daily scheduled run caps processing at 3 due conversations to stay within a short server execution budget. No consent means no proactive message.
- `HUMAN` switches a conversation to human takeover. A message sent from the Business App also pauses AI. The internal owner action can later resume or close the conversation.
- The WhatsApp assistant recommends only published journeys and displays verified package names, destinations, durations, inclusions and journey links. WhatsApp replies intentionally omit all prices; the Owner shares final pricing after the customer selects a package.
- A clear selection of a recommended package is saved to the CRM lead (journey slug, destination and duration), marks the lead QUALIFIED when it is NEW or CONTACTED, sets the conversation to OWNER_PRICING_PENDING, cancels proactive reminders and pauses AI for human takeover. Ambiguous selections ask the customer to choose by package name or option number.
- Payment, booking confirmation, complaint, refund and cancellation requests require a person.
- Text-only initial release: no media is downloaded or interpreted. Ask the customer to type the request.
- Message text is retained for 90 days by the WhatsApp message collection TTL index; the conversation record retains consent and state metadata.

## Suggested template copy

Create and obtain Meta approval for two fixed, parameter-free templates. The exact category and approval are determined by Meta; the integration does not assume approval.

1. `apex_travel_followup_1`: “Hello, would you still like help with your travel enquiry to The Apex Voyager India? Reply here and our team will assist. Reply STOP to opt out.”
2. `apex_travel_followup_2`: “This is a final follow-up about your travel enquiry with The Apex Voyager India. Reply here if you would like assistance. Reply STOP to opt out.”

Configure only the exact names and locale after Meta approves them. Do not send either template until its status is approved.

## Safe release sequence

1. Complete Coexistence onboarding with Meta's supported provider; verify the App still works.
2. Add Preview-only environment variables and the webhook URL; leave `WHATSAPP_AI_ENABLED=false`.
3. Verify webhook challenge and HMAC in Preview. Confirm customer inbound and Business App echo events are recorded once.
4. Create and approve the templates; verify opt-in, opt-out, `HUMAN`, and 24-hour-window tests.
5. Review the CRM owner controls and preview conversation flow.
6. Configure Production secrets only after approval. Enable `WHATSAPP_AI_ENABLED=true` as a deliberate Owner release action.

No number migration, production token, payment action, or automatic outbound campaign is performed by code changes alone.
