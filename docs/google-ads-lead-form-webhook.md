# Google Ads Lead Form webhook

The website can receive native Google Ads Lead Form submissions at:

`https://www.theapexvoyager.in/api/webhooks/google-leads`

## Configure the webhook

1. Create a strong, random webhook key. Store it as `GOOGLE_ADS_LEAD_FORM_WEBHOOK_KEY` in the Vercel environment where this webhook is deployed. Do not put it in browser code or send it in email/chat.
2. In Google Ads, open the relevant Lead Form asset. Under **Export leads from Google Ads → Other data integration options → Webhook integration**, enter the URL above and exactly the same webhook key.
3. Use **Send test data** and verify that the CRM receives a lead marked **Google test**. The webhook returns HTTP 200 only after the lead is accepted by the CRM; malformed requests return 4xx and temporary database errors return 503 so Google can retry.
4. Configure the same URL/key for every relevant form asset that should send leads to this CRM.

## What is saved

- Name, email, phone, destination, dates, travellers and budget are normalized into the canonical `Lead` collection where supplied by the form.
- Source is `google`; source detail is `google-lead-form`. Google test payloads are marked `google-lead-form-test` and in the internal Google provenance.
- Google campaign, ad group, creative, form and asset-group IDs plus `gclid` are retained in the internal `google` provenance so later offline conversion reporting can match verified bookings.
- The provider's `lead_id` is hashed with SHA-256 and used as `legacyRef` to make webhook redelivery idempotent. Raw lead id and webhook key are not logged.
- Only non-contact custom question answers are retained in Google provenance. Unknown payload fields are ignored.

This receiver does not claim ad spend or paid-booking ROAS. It captures the lead and click identifier; spend reporting, offline conversion upload and verified booking reconciliation are separate integrations.
