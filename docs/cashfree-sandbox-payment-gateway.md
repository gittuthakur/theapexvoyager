# Cashfree Payment Gateway — Sandbox-First Integration

## Scope of this release

This branch adds an Owner-only Cashfree sandbox integration for an existing PENDING_PAYMENT Booking:
- Create one Cashfree sandbox order using the stored Booking payable-now snapshot.
- Open Cashfree hosted checkout using the payment_session_id returned by Cashfree.
- Verify the exact raw webhook body with HMAC-SHA256 before parsing or processing it.
- Fetch order payments again from Cashfree's server API before accepting a payment state.
- Record a minimal, idempotent PaymentAttempt / PaymentEvent audit and provide Owner-triggered reconciliation.

IMPORTANT: This release does not enable customer-facing payment collection or live/production payments. A sandbox success is recorded only in the separate sandbox ledger. It never changes Booking.paymentStatus, Booking.status, supplier fulfilment, paid-booking revenue or ROAS.

The existing Booking creation service documents paymentMode FULL as a provisional schema placeholder. It is not an approved business policy. The Owner must still choose FULL or ADVANCE/DEPOSIT and approve an exact deposit rule, if applicable.

## Cashfree API contract

Sandbox Create Order endpoint: POST https://sandbox.cashfree.com/pg/orders
Get Payments for Order endpoint: GET https://sandbox.cashfree.com/pg/orders/{order_id}/payments
API version default: 2026-01-01
Authentication headers: x-client-id, x-client-secret, x-api-version
Create Order idempotency header: x-idempotency-key (stable UUID)

The order amount is taken from the persisted Booking record, never from the browser request. The Create Order response is checked for matching order ID, amount and INR currency before its payment session ID is stored.

References:
- https://www.cashfree.com/docs/api-reference/payments/latest/orders/create-order
- https://www.cashfree.com/docs/api-reference/payments/latest/payments/get-payments-for-an-order
- https://www.cashfree.com/docs/api-reference/payments/previous/v2023-08-01/payments/webhooks
- https://github.com/cashfree/cashfree-pg/blob/main/docs/Webhook.md

## Preview-only configuration

Create the following Vercel variables for Preview only, scoped to branch feat/cashfree-sandbox-payment-gateway:

| Variable | Value | Vercel type |
|---|---|---|
| CASHFREE_ENVIRONMENT | sandbox | plain |
| CASHFREE_SANDBOX_ENABLED | true | plain |
| CASHFREE_API_VERSION | 2026-01-01 | plain |
| CASHFREE_CLIENT_ID | Cashfree sandbox App ID | sensitive |
| CASHFREE_CLIENT_SECRET | Cashfree sandbox secret key | sensitive |

CASHFREE_CLIENT_SECRET is also used to verify Cashfree webhook signatures. Use sandbox credentials from the Cashfree merchant dashboard, not live credentials. Never commit or send credentials in chat or place them in NEXT_PUBLIC variables.

This repository currently has no Cashfree client ID or secret configured. Order creation remains unavailable until the Owner adds the two sandbox credentials.

## Webhook configuration

Configure this endpoint in the Cashfree sandbox dashboard:
https://<preview-deployment-host>/api/webhooks/cashfree

Subscribe to payment success, payment failed and user-dropped events. The receiver reads the exact raw body (bounded to 64 KB), verifies x-webhook-signature against timestamp + raw body, and only then parses the payload. It looks up an existing sandbox PaymentAttempt by provider and order ID, then calls Cashfree's Get Payments for Order endpoint. It checks order ID, INR currency, order amount and payment amount before recording a verified event.

Duplicate webhook delivery is safe to process again. Event records omit raw request bodies, customer email/phone, card data, payment session IDs and provider credentials.

## Owner sandbox console

Sign in as Owner on the matching Preview deployment and open:
/internal/payments/cashfree

1. Use a pending Booking reference from the isolated Preview database.
2. Create the sandbox order.
3. Open Cashfree hosted sandbox checkout.
4. Complete a Cashfree test payment.
5. The return page attempts server-side reconciliation; the Owner can also select Reconcile with Cashfree.

The order and reconciliation endpoints require an Owner session and same-origin write requests. The public webhook endpoint is accessible to Cashfree but rejects invalid signatures.

## Production release gates

Production is deliberately blocked in this branch. Before a separate production enablement:
- Complete Cashfree merchant KYC and enter the required Cashfree agreement.
- Approve the business policy: FULL or ADVANCE/DEPOSIT; if DEPOSIT, approve the exact percentage or fixed amount.
- Complete sandbox tests for success, failed, abandoned, duplicate webhook, amount mismatch, delayed payment and reconciliation.
- Configure live credentials and a separate production webhook in the Production environment only.
- Implement and review a separate customer checkout and verified-paid Booking state transition.
- Reconcile provider payments and settlements before counting paid-booking revenue or calculating ROAS.
- Obtain Owner approval for a separate production PR and release.

The sandbox service hard-codes the Cashfree sandbox base URL and only accepts sandbox configuration. The production readiness helper always returns ready=false and enabled=false. The presence of live credentials or an environment variable cannot activate live collection in this branch.

Cashfree's terms say the merchant must complete KYC and enter into the appropriate agreement before integrating/using the service. See https://www.cashfree.com/tnc, Section 5.1.