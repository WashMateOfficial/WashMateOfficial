# Square Seller-Connected Payments and Washer Payout Design

Status: current launch pricing is implemented on the feature branch for review; the migration has not been applied to any database and production activation remains disabled.

## Business rule

- Customer laundry price: $2.79 per pound, with a $35 minimum laundry charge per order.
- Customer pickup/delivery fee: flat $5.99 per order.
- Washer compensation target: $27 per standard bag, including every additional standard bag in the same order, plus one $5.99 pickup/delivery payment per order.
- The $5.99 customer pickup/delivery fee is passed through in full as the washer's order-level pickup/delivery compensation; it is not multiplied by bag count.
- Calculate all money in integer cents. The server and database calculate the order total; client-supplied totals are never trusted.
- Each new order snapshots the pricing version and estimated bag count. Later pricing changes must not rewrite historical orders or earnings.
- Square processing is estimated at 2.9% + $0.30 for pre-checkout accounting. Actual processing fees are saved after capture, and any difference from the washer compensation target is recorded for reconciliation.
- Taxes are recorded separately and are not platform revenue. Live checkout remains blocked until tax treatment and checkout tax configuration are verified.
- The WashMate remainder after washer compensation and estimated processing is a contribution estimate, not net profit; it excludes operating costs, refunds, taxes, insurance, marketing, and other expenses.

Example: a one-bag order has a washer compensation target of $32.99 ($27.00 bag compensation + $5.99 pickup/delivery). A two-bag order has a target of $59.99 ($54.00 bag compensation + $5.99 pickup/delivery), before any actual Square fee variance reconciliation.

## Checkout and dispatch sequence

1. Customer submits a booking request and sees a server-calculated quote.
2. Before payment is enabled, the system reserves/assigns an eligible, approved washer who has completed Square seller authorization and has an active connected account.
3. If no eligible connected washer can be assigned and reserved, do not create a payable checkout session. Offer another pickup window or a clear waitlist/support path.
4. Persist the assigned washer, quote breakdown, commission rate/version, and calculated cents before creating checkout. These values must not be accepted from client-supplied totals.
5. Create the payment using the assigned washer's OAuth-authorized Square seller account token. Use Square's Payments API and its application-fee field to collect the configured WashMate fee.
6. Verify Square webhook signatures and process payment events idempotently. Only a verified successful payment may confirm the order and pickup reservation.
7. If checkout fails or expires, release the reservation safely. Do not silently reassign a paid order; reassignment requires an explicit, audited operational workflow.
8. Record Square payment/order identifiers, seller merchant/location identifiers, application fee, processing fee when available, seller proceeds, refund status, and webhook event IDs for reconciliation.

## Seller connection (Square OAuth)

- Each washer connects their own Square seller account through Square OAuth.
- Request only the scopes needed for the agreed payment flow, including the Square application-fee permission PAYMENTS_WRITE_ADDITIONAL_RECIPIENTS and the payment/order scopes Square requires.
- Validate OAuth state against a server-side, one-time, expiring value to prevent CSRF.
- Exchange the authorization code only on the server.
- Encrypt access and refresh tokens at rest. Never expose tokens to browser/mobile clients, logs, analytics, or source control.
- Refresh tokens securely before access-token expiry; handle revoked, expired, and insufficient-scope responses by pausing eligibility and asking the washer to reconnect.
- Provide a washer-facing connection status and disconnect/revoke flow.
- Store the Square merchant and location identifiers associated with the authorized seller. Never use WashMate's own personal access token to represent a washer's seller account.

## Money flow and seller responsibility

The washer's connected Square account is the seller account for the payment. Square deducts processing fees and the application fee according to its seller-connected payment flow. WashMate computes a fixed application fee in cents so the estimated seller proceeds match the washer compensation target ($27 per standard bag plus one $5.99 pickup/delivery payment per order). Actual processing fees may differ from the estimate; the payment record stores actual fees and the seller-proceeds variance for reconciliation. The washer is paid according to their own Square settlement schedule; this design does not promise an immediate bank payout.

The application fee is the residual platform amount needed to fund the washer compensation target and estimated Square processing. It is not a separate customer surcharge or a percentage-based 20% commission. Square's application-fee cap depends on the total payment: 90% when the payment is at least USD $5, and 60% below USD $5. Validate the computed fee against the actual total payment before calling Square.

Because the washer is the Square seller for this payment flow, customer receipts, seller disclosures, tax reporting, cancellations, refunds, disputes, chargebacks, and service responsibility must be designed consistently with that arrangement and reviewed before launch. Do not represent WashMate as merchant of record unless a different approved payments arrangement is implemented.

## Security and operational controls

- All checkout creation, pricing, assignment, fee calculation, OAuth token use, and webhook handling are server-side.
- Do not trust client-supplied washer IDs, commission percentages, amounts, payment status, or Square identifiers.
- Enforce approved/active provider status, valid seller authorization, and service-area/availability eligibility before assignment.
- Keep the fixed launch compensation rules server-controlled. Snapshot the pricing version, customer totals, bag count, and washer target on each order so later pricing changes do not rewrite historical earnings.
- Use idempotency keys for Square payment creation and webhook processing.
- Do not store card numbers or CVVs.
- Keep sandbox credentials and sandbox seller accounts in preview only. No live checkout, production credentials, DNS, production database, or legacy production changes are part of this design approval.

## Implementation gates

1. Inspect the actual production schema and existing migrations before proposing any schema change; preserve historical Stripe/payment records for audit and refunds.
2. Implement and test commission math (including cent rounding, zero/invalid values, refunds, and non-service fee exclusions).
3. Implement washer Square OAuth, encrypted token storage, connection status, refresh, revoke, and reconnect handling.
4. Implement pre-payment washer reservation and checkout against that washer's connected seller account.
5. Implement signed webhook verification, idempotency, refund/dispute handling, and reconciliation.
6. Add admin controls and provider earnings views with an auditable breakdown.
7. Run unit, integration, authorization/RLS, and sandbox end-to-end tests before a separate production-readiness review.

## References

- Square, Collect Application Fees: https://developer.squareup.com/docs/payments-api/take-payments-and-collect-fees
- Square, OAuth API overview: https://developer.squareup.com/docs/oauth-api/overview
- Square, Receive Seller Authorization and Manage Seller OAuth Tokens: https://developer.squareup.com/docs/oauth-api/receive-and-manage-tokens
- Square, Refresh, Revoke, and Limit Scope of OAuth Tokens: https://developer.squareup.com/docs/oauth-api/refresh-revoke-limit-scope
