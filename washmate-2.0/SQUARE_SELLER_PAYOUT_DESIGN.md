# WashMate Payments and Contractor Payout Design

**Status:** Implementation in progress on `feat/washmate-merchant-checkout-contractor-ledger`, based on the Square guidance shared by the WashMate owner on December 27, 2026. Changes remain isolated from the Render deployment branch. No database migration has been applied and no live payment configuration has been changed.

## Decision direction

WashMate intends to operate as the actual customer-facing seller and provider of laundry services:

- The customer purchases the laundry service from WashMate LLC.
- WashMate is the merchant of record on the customer transaction and accepts the full customer payment into its own Square merchant account.
- WashMate is responsible to the customer for fulfillment, service quality, customer support, refunds, cancellations, disputes, and chargebacks.
- Washers are service contractors engaged by WashMate to fulfill WashMate orders. They do not sell directly to the customer, collect customer funds, or connect their own Square seller accounts as a prerequisite to receive work.
- After the order reaches the defined completion and approval state, WashMate records the contractor amount owed and pays it separately from WashMate business funds using an approved contractor-payment method.

The owner shared a Square response stating that this model can operate under a standard Square merchant account without Square Marketplace Services, provided WashMate is genuinely the seller and the transactions are bona fide sales by WashMate. Treat that response as supporting guidance, not as a substitute for account-specific written underwriting/compliance confirmation. Retain the original Square conversation and request a case/reference number before live activation.

## Payment and payout flow

1. Customer submits a booking and receives a server-calculated quote.
2. WashMate creates the booking and broadcasts it to all approved washers under the existing dispatch rule. The first washer to successfully claim the job receives it; the full pickup address remains restricted to the assigned washer.
3. After a washer claims the job, WashMate creates customer checkout against WashMate's own Square merchant account. The washer's Square OAuth connection is not involved.
4. The customer pays WashMate. The app must not mark the order paid or confirmed based only on a browser redirect; a verified, signed Square webhook/payment lookup is authoritative.
5. The assigned washer fulfills the order and records required milestones.
6. Once fulfillment is complete and any required admin/customer confirmation is satisfied, the system creates or releases the contractor earning as payable.
7. WashMate pays the contractor separately using Square Payroll contractor direct deposit/check or another approved payout provider/process. A payroll or payout provider integration must be separately evaluated; do not assume Square Payroll exposes an API suitable for automatic in-app payouts.
8. The payout result is reconciled to the exact local contractor-ledger entry. Duplicate requests, retries, refunds, reversals, and failed payouts must be idempotent and auditable.

## Pricing and compensation snapshot

Use the currently approved WashMate pricing rules recorded in the project handoff, not stale values from the former seller-connected draft:

- Laundry subtotal: 1 bag $25; 2 bags $35; 3 bags $45; 4+ bags requires a custom quote.
- Customer pickup/delivery fee: $5.99 per order.
- Contractor compensation: 65% of the laundry subtotal plus the full $5.99 pickup/delivery fee.
- WashMate gross share: 35% of the laundry subtotal, before payment-processing fees, operating expenses, refunds, applicable taxes, insurance, and other costs.
- Do not describe WashMate's 35% share as net profit.
- Calculate all amounts in integer cents on the server. Never trust client-supplied totals or contractor compensation.
- Snapshot pricing version, bag count, customer charges, tax, contractor compensation, and fee treatment on each order. Later pricing changes must not rewrite historical order or earning records.
- Record actual Square processing fees from the payment result where available; estimates are not final accounting values.
- Taxes must be determined and recorded separately by delivery jurisdiction. Do not assume Missouri and Kansas tax treatment is identical.

Example for one bag before tax: customer pays $30.99 ($25.00 laundry + $5.99 pickup/delivery); contractor compensation is $22.24 ($16.25 + $5.99); WashMate gross share is $8.75 before Square processing and other costs.

## Square integration boundary

### Keep

- WashMate's own Square application credentials and merchant account for customer checkout.
- Server-side Square Payments API / checkout creation using WashMate's own merchant authorization.
- Signed Square webhook verification, idempotent event processing, payment lookup, refunds, and reconciliation.
- Sandbox-first configuration and the live-checkout feature flag remaining disabled until all launch gates pass.

### Remove from the active checkout/payout path after code review and migration planning

- Requiring every washer to connect a Square seller account.
- Washer Square OAuth authorization as a condition of being eligible for dispatch or payout.
- Seller-specific checkout, seller application-fee calculations, and any assumption that washer proceeds settle directly through Square.

Do not immediately delete existing OAuth routes, token columns, tables, or historical records. First inspect all references, audit existing sandbox/production data, confirm no customer or accounting workflow depends on them, then deprecate in a separate reviewed change. Preserve historical payment and seller-connection records needed for audit.

### Credentials and environment

- Keep Square credentials server-side only; never expose or commit them.
- Keep `SQUARE_LIVE_CHECKOUT_ENABLED=false` until account profile, tax treatment, worker model, sandbox payment lifecycle, refund handling, and contractor payout reconciliation are verified.
- Retain only environment variables required by the WashMate-owned merchant flow after a code reference audit. Do not remove `SQUARE_TOKEN_ENCRYPTION_KEY` or OAuth-related configuration until code and stored-data dependencies are understood.
- The Square location currently discussed by the owner was entered as a test address. Do not treat it as WashMate's actual operating address. Verify and correct the Square business profile using the real registered/operating business information before live processing; do not invent or infer an address.

## Contractor earnings ledger

Implement or confirm a server-authoritative ledger with at least:

- `pending`: order not yet fulfilled/approved; amount is not yet payable.
- `approved`: contractor amount is approved and owed.
- `scheduled`: included in a payout batch or payment instruction.
- `paid`: payout provider confirms successful payment and the exact provider reference is stored.
- `failed`: payment failed; amount remains outstanding until resolved.
- `held`: amount is temporarily withheld for a documented dispute, refund, chargeback, or review.
- `reversed`: a prior earning/payment adjustment has been recorded with a reason and linked reference.

Each ledger entry should include contractor ID, order ID, currency, amount in cents, pricing/compensation version, status, timestamps, payout batch/reference, and an audit trail. Enforce one payable earning per order/contractor allocation unless an explicit adjustment is recorded. Never infer a payout match from amount, date, or row order alone.

Admin tools should support reviewing earnings, approving batches, retrying failed payouts safely, recording external/manual payments with a reference, and exporting reconciliation records. Contractor views should show earned, pending, scheduled, paid, and adjustment amounts without exposing other contractors' or customer payment data.

## Square Payroll and payout-provider evaluation

Square's response shared by the owner identifies Square Payroll as a way to add contractors and pay them by direct deposit or check, with 1099-NEC support. Evaluate it as an operational payout option, subject to:

- Confirming WashMate's eligibility, supported states, contractor onboarding requirements, fees, funding timing, and 1099 workflow directly with Square.
- Confirming whether any supported API or automation exists before designing an in-app integration. Do not claim or assume an API.
- Deciding who reviews and approves each payout batch and how the result is imported/reconciled into WashMate.
- Comparing a separate ACH provider only if it supports the required contractor payment, identity, tax reporting, compliance, and reconciliation needs.

Do not collect or store contractor bank account details in WashMate if a payroll/payout provider can securely collect and maintain them.

## Legal, tax, and account-verification gates

The payment processor's acceptance of WashMate as merchant of record does not decide worker classification or tax obligations. Before live checkout and payouts:

1. Obtain account-specific written Square confirmation (case/reference number) that WashMate's actual service-seller arrangement and intended contractor payouts are acceptable for the WashMate merchant account.
2. Have Missouri counsel review the WashMate LLC customer contract, contractor agreement, actual operating practices, control/independence factors, insurance, liability, and worker classification.
3. Have counsel/tax support review Kansas operations and applicable business registration, sales-tax, and laundry-related tax/surcharge obligations for services delivered in Kansas.
4. Confirm WashMate's real business address and legal entity details in Square. The previously discussed Kansas address was a test address and is not evidence of the actual business location.
5. Define customer terms, refunds, cancellations, rewash/loss/damage responsibility, chargeback evidence, contractor terms, and customer disclosures consistently with WashMate being the service provider.
6. Confirm the business bank account used for Square settlement and contractor funding. The prior connected-account lookup returned no bank-account records; that did not conclusively establish whether a settlement account is linked.

## Implementation sequence

1. **Read-only audit:** inspect the current WashMate 2.0 Square checkout, OAuth, webhook, database schema/migrations, order, dispatch, and payout code. Identify every washer-Square dependency and every existing payment/ledger table. Do not modify production.
2. **Sandbox merchant checkout:** verify that customer payments are created on WashMate's own Square merchant account after the washer claims an order; verify signed webhooks, idempotency, refunds, and order state transitions.
3. **Ledger design:** map existing tables first. Add migrations only if required, with explicit RLS policies, audit history, unique constraints, and rollback plan. Use preview/staging only.
4. **Contractor payout operations:** evaluate Square Payroll and alternatives; initially use a controlled admin-approved payout batch if no safe supported API exists. Record exact external payment references.
5. **Remove seller-connected dependency:** only after the new flow passes sandbox tests and existing records are reconciled, disable washer OAuth requirements in a separate code change. Preserve historical records and keep rollback possible.
6. **End-to-end test:** customer signup → quote → booking → broadcast → first washer claim → WashMate Square sandbox checkout → verified payment → fulfillment → approved contractor earning → payout batch → exact payout reconciliation → refund/failure scenarios.
7. **Independent launch review:** confirm Square written guidance, legal/tax review, bank settlement configuration, monitoring, support/refund procedures, and production readiness before any live activation.

## Explicit non-actions and safety boundaries

- No production database changes or migrations without a separate, explicit approval.
- No live Square checkout, live charge, refund, or contractor payment during this design phase.
- No changes to production credentials, bank accounts, business address, DNS, or Render production settings.
- No deletion of existing seller OAuth/payment data.
- Keep Render as the selected hosting platform; do not move this work to Vercel.
- Preview and sandbox work must use test data and test credentials only.

## Decision record

This document supersedes the previous seller-connected washer payment design as the intended direction. The former design remains useful as historical context only. The new model is a proposed architecture supported by the Square guidance the owner shared; implementation and live activation remain gated by account-specific Square confirmation, legal/tax review, code/schema audit, and successful sandbox end-to-end tests.


## Read-only code audit — current development branch

The following findings are from the repository's `washmate-2.0-foundation` branch. They identify implementation work; they are not production observations and do not imply that a live payment or database has been changed.

### Existing flow that can be preserved

- `app/api/checkout/create/route.ts` already creates the booking, reserves a pickup window, broadcasts the order to approved washers, and returns an `awaiting_washer_claim` response without charging the customer. This matches the desired order-first, claim-first flow and should be preserved.
- The existing dispatch/claim database functions should remain intact. The new payout model does not require changing the approved-washer broadcast or first-successful-claim rule.

### Existing seller-connected assumptions that must change

- `app/api/checkout/intent/route.ts` currently requires an active `square_seller_connections` row for the assigned washer and returns that washer's Square location ID to the client.
- `app/api/checkout/pay/route.ts` currently calls `getSquareSellerAccessToken(order.provider_id)`, creates the charge using that washer's access token, and sends `app_fee_money`. It also reconciles payment proceeds against the washer target. This is the primary checkout change: the charge must use the single WashMate-owned merchant authorization, with no washer application fee or seller proceeds split.
- `app/api/square/webhook/route.ts` currently imports `getSquareSellerAccessToken` and its `squareGet` helper fetches Square resources using the assigned provider's token. Payment and refund lookups must instead use the WashMate merchant authorization and validate the WashMate merchant/location identity.
- `app/api/square/connect/start/route.ts`, `callback/route.ts`, `disconnect/route.ts`, and `status/route.ts` implement OAuth routes for provider/admin profiles. The provider-facing connect requirement should be removed from washer eligibility and payout UI. A single WashMate-owned merchant authorization may still be needed; `getSquarePlatformAccessToken()` already exists in `lib/payments/square.ts`, but it currently finds the one admin profile and delegates to that profile's stored Square seller connection. It is not currently used by checkout. Confirm the intended owner-account authorization and the exact merchant identity before using it.
- `lib/payments/commission.ts` still declares a 20% default commission. Do not reuse that default for the new model. Audit all call sites and align or retire the helper so it cannot silently override the approved 65% contractor share / 35% WashMate gross share.
- `supabase/migrations/20261227180000_approved_bag_tier_pricing_and_washer_split.sql` already snapshots the 65% contractor target plus the full $5.99 order fee and estimates processing fees. Its current comments and columns describe seller proceeds/application fees. Review the actual preview schema and existing rows before adapting this accounting to a company-revenue / contractor-liability ledger; do not blindly rename or delete columns.
- `app/api/webhooks/square/route.ts` is a backward-compatible alias; the canonical webhook implementation is `app/api/square/webhook/route.ts`.

### Required implementation changes after gates pass

1. Keep booking creation, dispatch broadcast, first-claim-wins, and address privacy unchanged.
2. Update checkout intent so it verifies the WashMate merchant configuration rather than a washer Square connection; do not expose access tokens to the browser.
3. Update checkout payment creation to use the single WashMate merchant authorization and location. Remove `app_fee_money`, washer seller-proceeds assumptions, and per-washer token lookup. Keep server-side order total verification, idempotency, source/verification token handling, and no-charge-on-failure behavior.
4. Update the canonical webhook to verify events against the WashMate webhook signature URL/key, resolve the WashMate merchant account, and update payment/order/refund records idempotently. Never select a seller token from `order.provider_id`.
5. Implement the contractor ledger and admin payout batch/reconciliation workflow using a new additive migration only if the existing schema cannot safely support it. Establish RLS, audit history, unique order/contractor earning constraints, and payout provider references.
6. Update washer earnings/payout screens to show WashMate-approved earnings and payout statuses, not instructions to connect a personal Square seller account.
7. Remove washer Square OAuth as an eligibility or payout prerequisite. Retain existing OAuth data/routes until a separate deprecation migration and audit confirms they are no longer needed.
8. Add sandbox tests for the entire customer payment → fulfillment → contractor earning → manual/Payroll payout → reconciliation lifecycle, including duplicate webhooks, refunds, chargebacks, failed payouts, and retry safety.

The current code audit confirms that the main payment path is still seller-connected. The revised document alone does not switch the app to the new merchant-of-record model.


## Implementation branch progress — December 28, 2026

PR #72 merged the merchant-checkout and contractor-ledger implementation into `washmate-2.0-foundation`. Render automatically attempted the merge commit and the build failed at ESLint. The follow-up branch `fix/washmate-post-merge-accounting-and-render-build` is based directly on the updated Render-connected branch and contains four focused follow-up changes; it has not been merged or deployed.

### Implemented in the branch

- Corrected the contractor ledger's ordinary-earning uniqueness rule with a partial unique index on `(order_id, contractor_id)` where `adjustment_of is null`.
- Added an idempotency key to contractor earning events and a server-only RPC that creates one pending earning after a verified Square payment. The amount is 65% of the laundry subtotal plus the full order pickup/delivery fee.
- Added an atomic Square webhook claim function with a five-minute processing lease and retry handling.
- Switched checkout intent, payment creation, Square payment lookup, and customer refund creation to WashMate's administrator-owned Square merchant authorization. Customer charges no longer send `app_fee_money`.
- Added merchant/location identity checks using `SQUARE_PLATFORM_MERCHANT_ID` and `SQUARE_PLATFORM_LOCATION_ID`. Missing or mismatched values fail closed.
- Added refund reconciliation against the Square refund ledger and enabled customer refund requests for verified Square payments. Unpaid contractor earnings are held while refunds are pending or completed; failed/rejected refunds release the hold only when no other refund remains open.
- Removed washer Square OAuth as a dispatch/claim eligibility requirement, including the admin dispatch API and UI, while preserving washer approval, training, screening, broadcast, and first-claim-wins checks.
- Replaced the washer Square seller-connection screen with a contractor earnings ledger view and added an administrator company-Square connection page. Company checkout links are issued only after the washer claims an order and the WashMate merchant connection is verified.
- Added database guards for contractor earning status transitions, immutable paid/reversed rows, payout-batch transitions, refund holds, and audit events.
- Added admin controls to approve delivered contractor earnings, create/approve payout batches, record exact external payment references, mark payout failures, retry eligible failed earnings, and cancel unpaid batches. These are ledger controls only; no money is transferred automatically.
- Added a recovery path for Square payment confirmations arriving after an order was cancelled or refunded; such payments are flagged for manual review and do not create contractor earnings.
- Checkout sessions are safely refreshed per order, and customer checkout links use the originating request host so preview links do not point at the production customer domain.
- Corrected the Render ESLint failures by escaping apostrophes in the dispatch and company Square pages.
- Added gross-revenue accounting so the order records WashMate's 35% gross share separately from actual/estimated Square processing costs; Square application fees remain zero.
- Added a database trigger that places unpaid contractor earnings on hold when an order is cancelled or refunded.
- Corrected payout-batch retry eligibility so earnings from a cancelled batch can be placed into a new batch after review.
- Hardened contractor earning creation to verify the paid Square payment matches the order, customer, assigned contractor, currency, and amount before recording an earning.
- Reconciled Square Dashboard refunds as external refund events, held unpaid contractor earnings, and included external refunds in customer refund limits and payout approval checks.

### Still required before follow-up merge

1. Run TypeScript, ESLint, production build, and SQL migration validation on the follow-up branch. The previous Render build compiled successfully but failed on the two JSX apostrophe lint errors; those two lines are now corrected.
2. Exercise the full Sandbox lifecycle: washer claim, company checkout, duplicate/late webhooks, customer refund request, refund approval/rejection/failure, payout batch cancellation, payout success/failure, and retry.
3. Complete a separately reviewed adjustment workflow for completed refunds after contractor earnings have already been paid. The current implementation deliberately holds unpaid earnings and does not silently rewrite paid rows.
4. Review remaining legacy seller-connected tables, routes, and helper references. Historical records must be retained; only washer-facing connection requirements should be retired.
5. After administrator OAuth is connected in preview, set `SQUARE_PLATFORM_MERCHANT_ID` and `SQUARE_PLATFORM_LOCATION_ID` to the exact merchant/location values shown on `/admin/square`. Do not copy access tokens into environment variables or browser code.
6. The connected preview database currently stops at migration `20261227234414`; all 15 migrations dated `20261228` remain unapplied. Review and apply them to preview only after explicit approval, then run end-to-end Sandbox tests. Production remains untouched.

