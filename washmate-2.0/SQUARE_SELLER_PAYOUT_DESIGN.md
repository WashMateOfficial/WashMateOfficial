# Square Seller-Connected Payments and Washer Payout Design

Status: approved starting design; implementation and production activation are not yet complete.

## Business rule

- Default WashMate application commission: 20%.
- Default washer share of the laundry-service subtotal: 80%.
- The commission is configurable by an authorized administrator, with 20% as the initial default.
- Calculate money in integer cents. Round the WashMate application fee to the nearest cent; washer service share is the exact remainder so the two allocations always reconcile to the service subtotal.
- The commission base is the laundry-service subtotal only. Do not apply the 20% commission to sales tax, distance/pickup/delivery fees, or customer tips.
- Customer tips are assigned 100% to the fulfilling washer.
- Distance fees are separately itemized and assigned to the provider responsible for the driving/fulfillment leg, according to the order's recorded fulfillment arrangement.
- Taxes are recorded separately and are not platform commission revenue.
- Processing fees, refunds, chargebacks, and adjustments must be recorded separately and disclosed in the applicable customer/provider terms. Do not describe the gross application fee as net profit.

Example: for a $30.00 laundry-service subtotal, WashMate's application fee is $6.00 and the washer's service share is $24.00, before processing fees, refunds, taxes, or other adjustments.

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

The washer's connected Square account is the seller account for the payment. Square first deducts its processing fee from the payment, then credits the configured application fee to WashMate's developer Square account, and credits the remaining balance to the washer's Square seller account. Therefore, the washer's 80% service share is the gross contractual allocation before processing fees; the seller's resulting Square balance is lower by the applicable processing fee. The washer is paid according to their own Square settlement schedule; this design does not promise an immediate bank payout.

The application fee must be a fixed amount in cents derived from the configured percentage of the laundry-service subtotal, not a second customer-facing 20% surcharge. Remove the previous separate 2% WashMate customer line item when this replacement checkout is implemented; do not stack it with the 20% application commission. Square's application-fee cap depends on the total payment: 90% when the payment is at least USD $5, and 60% below USD $5. Validate the computed fee against the actual total payment before calling Square.

Because the washer is the Square seller for this payment flow, customer receipts, seller disclosures, tax reporting, cancellations, refunds, disputes, chargebacks, and service responsibility must be designed consistently with that arrangement and reviewed before launch. Do not represent WashMate as merchant of record unless a different approved payments arrangement is implemented.

## Security and operational controls

- All checkout creation, pricing, assignment, fee calculation, OAuth token use, and webhook handling are server-side.
- Do not trust client-supplied washer IDs, commission percentages, amounts, payment status, or Square identifiers.
- Enforce approved/active provider status, valid seller authorization, and service-area/availability eligibility before assignment.
- Ensure only authorized admins can change the commission. Audit every change and snapshot the applied rate on each order so later configuration changes do not rewrite historical earnings.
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
