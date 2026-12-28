# WashMate Stripe Connect Express onboarding and transfer release

This implementation is sandbox-only. It does not activate live booking, create a live connected account, or make a live transfer.

## Agreed operating model

- New washer accounts only; do not attach or migrate pre-existing personal Stripe accounts.
- Stripe Accounts v2 recipient configuration.
- Express dashboard access.
- Embedded onboarding and connected-account components.
- WashMate is the fee collector and negative-balance liability owner.
- Customer charges stay on the WashMate platform account. Washer funds move later through separate charges and transfers.
- WashMate owns customer refunds and disputes.
- Stripe Radar defaults are the initial fraud-screening choice; custom Radar rules are deferred.
- Washer transfer is held until the order is confirmed delivered and no refund/dispute hold remains.
- The transfer to the connected Stripe balance is distinct from the subsequent Stripe bank payout.

## Sandbox environment

Required on the non-production preview service:

- `STRIPE_ENVIRONMENT=sandbox`
- `STRIPE_SECRET_KEY=sk_test_...`
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...`
- `STRIPE_V2_API_VERSION` is fixed in the server helper; do not override it from client input.

The following remain separate:

- `STRIPE_WEBHOOK_SECRET` signs the platform payment webhook.
- `STRIPE_CONNECT_WEBHOOK_SECRET` signs Accounts v2 thin events.
- `STRIPE_CONNECT_ENABLED=false` keeps customer booking paused.
- `STRIPE_CONNECT_ONBOARDING_ENABLED=false` independently gates new washer account creation and embedded onboarding.
- `STRIPE_CONNECT_PAYOUTS_ENABLED=false` independently gates admin-authorized washer transfers.
- These separate switches allow sandbox onboarding and transfer acceptance testing without opening customer booking. Do not enable any switch until its corresponding acceptance checks and platform-owner approval are complete.

Never put secret values in source control, client-side code, or chat.

## Washer onboarding

1. An authenticated washer with an approved WashMate application opens `/washer/stripe-onboarding`.
2. The washer explicitly selects **Start Stripe payout setup**.
3. WashMate creates a new Accounts v2 recipient account with Express dashboard access, US individual identity, USD default currency, platform fee collection, and platform loss liability.
4. WashMate stores the returned account ID in `stripe_connected_accounts`. Stripe's idempotency key is tied to the washer user ID so a retry does not create a second account.
5. WashMate creates a short-lived Account Session and renders embedded onboarding, notification, account-management, and payouts components.
6. The Accounts v2 Connect webhook synchronizes the recipient transfer capability and outstanding requirements.
7. Washer payout eligibility remains blocked until Stripe reports `stripe_transfers.status=active`.

The browser never receives the platform secret key or a connected account ID.

## Transfer release

The existing admin-only endpoint `POST /api/admin/payouts/stripe/release` processes approved earnings. It:

- requires an approved earning;
- verifies the order is delivered, non-test, and assigned to the earning owner;
- verifies a matching successful Stripe payment;
- blocks pending or completed refunds and active disputes;
- re-fetches the connected account from Stripe and checks active transfer capability;
- creates a transfer tied to the original charge with a stable order transfer group and per-earning Stripe idempotency key;
- records the transfer ID in the earning ledger and emits an audit event.

The database migration adds a unique transfer-ID index and a trigger that rejects transfer references unless the earning is in a valid post-transfer state, the order is delivered and non-test, the payment succeeded, and the connected account is active. The API blocks active refunds/disputes before release; the trigger permits audited held/reversed states for race-safe recovery.

The existing release worker reserves each earning as scheduled, uses the source charge when creating a transfer, and reverses a transfer if a refund/dispute hold wins the race. The recorded `paid` earning state means **transferred to the connected Stripe balance**, not necessarily deposited to the washer's bank. Stripe controls the connected account's subsequent bank payout schedule.

## Required acceptance tests before enabling customer booking

- [ ] Build and typecheck the feature branch.
- [ ] Apply the transfer guard migration only to a disposable/staging database.
- [ ] Verify new washer account creation is idempotent under retries.
- [ ] Confirm Radar for Platforms is enabled in the sandbox with Stripe defaults; do not add custom rules at launch.
- [ ] Complete embedded onboarding using a Stripe test account and verify transfer capability becomes active.
- [ ] Verify an unapproved washer cannot create an account or session.
- [ ] Verify a washer without active transfer capability cannot receive a transfer.
- [ ] Verify no transfer can be recorded before order status is delivered.
- [ ] Verify test orders, unpaid orders, pending refunds, completed refunds, and active disputes all block release.
- [ ] Verify duplicate admin release requests produce one Stripe transfer and one ledger transfer ID.
- [ ] Verify insufficient platform available balance returns a recoverable error and does not mark the earning paid.
- [ ] Verify transfer reversal updates the earning ledger safely.
- [ ] Verify Express payouts component shows Stripe-managed bank payout status.
- [ ] Complete customer Checkout Session and webhook end-to-end tests separately; the current test booking endpoint still returns `paymentRequired: false`.

## Rollout boundaries

This feature branch is not merged or deployed. No Stripe Dashboard settings or environment secrets have been changed. No Stripe connected account or transfer has been created by this implementation work. Keep customer booking paused until all acceptance tests pass and the platform owner separately approves sandbox activation.
