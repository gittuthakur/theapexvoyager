# CRM Manual Payment Tracking

## Purpose

This owner-only CRM workflow allows The Apex Voyager India to record customer-reported UPI, bank-transfer, cash, and other manual payments while Cashfree production onboarding is pending. It is a lead-level operational ledger. It does not make a booking, confirm a supplier, or modify the separate Cashfree sandbox or Booking payment state.

## Workflow

1. Record the amount in INR, payment method, date, optional UTR/transaction reference, and internal note.
2. Every new record is saved as `PENDING_VERIFICATION`.
3. Check the actual bank statement or cash receipt. A customer screenshot alone is not proof that funds reached the business.
4. Select Verify only after receipt is confirmed, or Reject with a reason if the funds cannot be confirmed.
5. The ledger stores the recorder, verifier, timestamps, and status history. Amount, method, date, and transaction reference are not editable after creation; incorrect entries are rejected and re-entered.

## Accounting rules

- Only `VERIFIED` amounts count as received.
- Pending and rejected amounts are displayed separately and never reduce the outstanding balance.
- Balance is calculated only when the lead has an agreed `finalAmount`; otherwise the UI shows that the total is not set.
- If verified receipts exceed the agreed total, the CRM displays an overpayment warning.
- This lead-level operational register is not a statutory accounting ledger, tax invoice, bank reconciliation, refund system, or proof of supplier payment.

## Security and scope

- All API methods require the existing server-side OWNER session and same-origin checks on writes.
- Payment records are stored separately from Lead documents in MongoDB.
- A normalized transaction reference is uniquely indexed to reduce duplicate entry.
- The system does not upload payment screenshots, store card/bank credentials, send customer messages, invoke any payment provider, or mark a Cashfree/Booking record as paid.
- Production Cashfree checkout remains a separate, approval-gated release.
