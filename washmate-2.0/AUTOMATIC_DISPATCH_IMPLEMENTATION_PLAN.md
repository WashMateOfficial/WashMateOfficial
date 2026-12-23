# Automatic Dispatch Implementation Plan

Status: prepared for implementation and review; not deployed.
Base branch: `washmate-2.0-foundation`.
Feature branch: `feature/automatic-dispatch-exact-location`.

## Goals

Move WashMate's current administrator-selected washer flow toward automatic assignment using verified washer eligibility, exact pickup coordinates obtained only through an approved user-authorized location method, distance, service coverage, equipment, capacity, and real-time availability.

Preserve existing customer, washer, administrator, onboarding, Square, and test-data behavior until the feature is reviewed and separately approved.

## Location method (no paid geocoding)

- Keep the existing manual pickup-address entry. Do not add Google Places, paid autocomplete, paid geocoding, or a paid geocoding dependency.
- Obtain exact pickup coordinates only after an explicit, user-initiated browser/device location-permission prompt (for example, the browser's native Geolocation API). Explain why location is requested and use it only for dispatch.
- The customer must be able to decline location permission. Do not silently infer coordinates from a ZIP code or address text.
- If precise coordinates are unavailable, do not run automatic distance ranking. Keep the order in a safe pending-dispatch state and route it to an authorized administrator for manual assignment or a customer-assisted retry.
- Persist coordinates as restricted operational data, separate from public dispatch preview fields. Never expose exact coordinates or street address to unassigned washers.
- Consider storing coordinate precision only as needed for dispatch; restrict read access to service-role/authorized backend and the assigned washer after assignment.

## Dispatch eligibility

At assignment time, validate on the server/database, not only in UI code:

1. Provider account is approved and role is provider.
2. Washer application is approved; screening is clear and authorized, or a valid, unexpired provisional clearance is present and not revoked.
3. Training and quiz requirements are complete (including current minimum score).
4. Required identity/license and equipment/worksite checks are satisfied.
5. Required partner-laundromat access is approved where applicable.
6. Square seller connection is active if the order's payment flow requires seller-connected Square.
7. Washer is online/available, within supported service area, offers the required service, has compatible equipment, and has remaining daily/batch capacity.
8. Pickup window and reservation hold are still valid.
9. Order remains eligible and unassigned.

Reuse and reconcile existing dispatch functions and admin eligibility logic rather than creating a parallel policy with weaker checks. Make one shared eligibility rule authoritative.

## Ranking and atomic assignment

- Rank eligible washers by calculated distance from the authorized pickup coordinates, then use capacity/availability and a deterministic tie-breaker (for example, least active workload, then oldest last-assignment timestamp).
- Define whether distance means straight-line distance or road distance. Do not label straight-line distance as driving distance.
- Use a single database transaction/RPC to re-check eligibility and atomically reserve/assign the order. Lock the order and selected washer capacity rows; enforce a unique active assignment per order and prevent capacity overbooking under concurrency.
- If the top-ranked washer becomes unavailable between ranking and claim, try the next eligible washer within the same bounded dispatch operation.
- If no eligible washer exists, leave the order unassigned, do not create a payable checkout, and notify the customer/admin with a clear retry/manual-review path.

## Privacy boundaries

- Unassigned washers see only a sanitized dispatch preview: service type, estimated load/weight, broad area/distance band, pickup time window, and non-identifying requirements.
- Do not include customer name, phone, email, street address, exact coordinates, access codes, or private instructions in the unassigned dispatch API response.
- After successful assignment, only the assigned washer and authorized administrators may retrieve full pickup details.
- Re-check assignment ownership on every order-detail/address request; do not rely on hidden UI fields.
- Revocation or loss of eligibility blocks new assignments. Existing assignments require an audited admin reassignment/cancellation workflow.

## Checkout and lifecycle

- Preserve the existing Square payment/webhook implementation and its idempotency checks.
- Confirm whether the current order creation and payment state machine creates an assigned pending-payment order before checkout. Automatic dispatch must be wired into that exact lifecycle without charging before a valid assignment.
- If payment fails or the checkout hold expires, release capacity and pickup-window holds safely and make the order eligible for a controlled reassignment/retry according to policy.
- Payment success, pickup, completion, refund, and seller payout reconciliation must remain distinct states and be auditable.

## Dashboard and reporting

- Washer dashboard: assigned jobs only, with full address after assignment; current availability and capacity controls.
- Customer dashboard: assignment status, payment status, pickup progress, completion, receipt.
- Admin dashboard: dispatch queue, assignment rationale (distance, capacity, availability), overrides, reassignment, exceptions, and audit history.
- Revenue/payout reporting must use actual payment, refund, application-fee, and Square seller settlement records. Do not infer washer payouts merely from order completion.

## Test plan (use isolated fixtures; do not alter existing test data)

1. Location permission granted: valid coordinates flow to backend securely.
2. Location permission denied/unavailable: no guessed coordinates and no automatic assignment; safe admin fallback.
3. Exact eligibility: unapproved, revoked, expired provisional, incomplete training, inactive Square, missing equipment/service/ZIP coverage, or offline washers are excluded.
4. Distance ordering: closest eligible washer selected; fallback to next eligible when first becomes unavailable.
5. Capacity: weight, equipment, daily limits, and batch limits are enforced.
6. Concurrency: two simultaneous orders/claims cannot overbook a washer or assign one order twice.
7. Privacy: unassigned washer cannot read customer identity, address, phone, private notes, or exact coordinates; assigned washer can read only their assigned order.
8. Payment: no checkout if no washer is assigned; payment webhooks remain idempotent; failed/expired payment releases reservations correctly.
9. Lifecycle: pickup, completion, refund, cancellation, and payout reconciliation remain consistent.
10. Regression: existing onboarding, manual admin assignment, customer booking, test accounts, and existing records remain intact.

## Safety / release boundary

- This branch contains planning only until code and migrations have been reviewed.
- Do not merge to `washmate-2.0-foundation`, alter the production database, copy test data, change production secrets, or deploy from this branch without explicit approval.
- Before implementation, inspect the full definitions and call sites of the existing automatic reservation RPC, checkout creation, Square webhook, availability controls, and admin dispatch route. Confirm staging/live project separation and migration state.
