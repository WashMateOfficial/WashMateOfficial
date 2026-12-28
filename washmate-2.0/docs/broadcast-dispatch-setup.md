# WashMate broadcast dispatch configuration

## Behavior

- Every fully approved, checkout-ready washer is written to the order's broadcast outbox.
- The recipient query deliberately has no online-presence, service ZIP, distance, or radius filter.
- Each washer sees a public order summary in `/washer/dispatch`; the full street address is never copied into the broadcast table.
- The board refreshes through Supabase Realtime and also loads persisted broadcasts when a washer signs in later.
- `wm_claim_broadcast_order` is the atomic first-claim-wins gate. It verifies the washer is an intended broadcast recipient, assigns the order and Stripe payment reservation in one transaction, and extends the pickup hold.
- The winner receives a secure 30-minute Stripe checkout URL. Customer payment remains required before fulfillment begins.
- Email and push attempts are persisted per recipient. Failed sends can be retried; email remains pending if Resend is not configured.

## Required preview service settings

Add these to the WashMate preview Render service (do not place secrets in source control):

- `RESEND_API_KEY`: API key from the Resend account.
- `WASHMATE_FROM_EMAIL`: verified sender, e.g. `WashMate <orders@your-verified-domain>`.
- `DISPATCH_WORKER_SECRET`: long random secret shared with the GitHub Actions secret of the same name.
- `NEXT_PUBLIC_SITE_URL`: the canonical preview or production URL appropriate to the service.

Add a GitHub Actions repository variable:

- `DISPATCH_WORKER_URL`: base URL of the Render service, without a trailing slash.

Add a GitHub Actions repository secret:

- `DISPATCH_WORKER_SECRET`: same value as the Render environment variable.

Resend requires a verified sending domain. Until the key and sender are configured, the database outbox retains email notifications as pending and the washer website board remains available.

## Delivery and retries

Order creation attempts immediate delivery when `DISPATCH_WORKER_SECRET` is present. The GitHub Actions workflow `.github/workflows/washmate-dispatch-fanout.yml` provides a manual worker trigger.

The outbox is durable and failed records remain available for retry. A recurring Render Cron job (or a scheduled workflow on the repository's default branch) still needs to be provisioned after the preview service is running this code. GitHub scheduled workflows run only from the repository's default branch, so the feature-branch workflow is intentionally manual-only until this is wired to the deployed preview service.

## Push notifications

The database has a secure token registry and the fanout worker sends Expo Push notifications to registered tokens. The current 2.0 mobile client does not yet register Expo push tokens, so email plus the persisted/realtime website dispatch board are the active delivery paths until mobile token registration is added. This does not require washers to be online.

## Staging verification checklist

1. Apply migration `20261223150000_broadcast_to_all_approved_washers.sql` to the WashMate staging project only.
2. Confirm a newly created pending-payment order creates one `washer_order_broadcasts` row for each fully approved washer, including washers with no active presence and without ZIP/radius filtering.
3. Confirm each row contains only the ZIP-level summary, not the street address.
4. Confirm each washer can read only their own broadcast rows.
5. Confirm two simultaneous claim requests yield exactly one successful assignment; the other returns a conflict.
6. Confirm the Stripe payment row receives the winning washer ID, the pickup hold is extended, and no customer checkout is generated before a claim.
7. Confirm the winner receives a 30-minute checkout link and Stripe webhook moves the paid order to `pickup_scheduled`.
8. Confirm email retries, missing Resend configuration, and admin checkout fallback.

Do not apply this migration to production or deploy the production service as part of staging validation.
