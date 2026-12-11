# Architecture Decisions — WashMate 2.0

## Selected application foundation

- **Framework:** Next.js 15 App Router.
- **Language:** TypeScript with strict type checking.
- **UI:** React 19 and project-owned CSS.
- **Runtime:** Node.js.
- **Source control:** GitHub repository `WashMateOfficial/WashMateOfficial`; development work stays on `washmate-2.0-foundation`.
- **Preview hosting:** Render Node.js web service `washmate-2-0-preview-tpt9`, built from `washmate-2.0` on the development branch.
- **Backend:** Supabase project `Washmate` (`nloqshcqimmcxobrmepo`) for PostgreSQL and Supabase Auth.
- **Payments:** Not enabled. The prior WashMate Stripe account was reported closed; a new verified business-owned processor account is required before checkout or payouts.
- **Production hosting/domain:** No production cutover authorized. Keep the legacy production site, DNS, and production credentials unchanged.

## Current verified state (December 2026)

| Area | Verified state |
|---|---|
| GitHub | Connected; development branch exists and is writable |
| Render preview | Service exists, auto-deploys from the development branch, and latest inspected deployment was live |
| Supabase | Correct populated project is `nloqshcqimmcxobrmepo`; a separate empty project `tkjmgxiyajbioxgzjglp` must not be used |
| Database | Marketplace, customer, provider, order, payment, dispatch, equipment, and laundromat tables exist; 14 prior migrations were recorded before the latest hardening migration |
| Authentication | Supabase Auth client, signup/sign-in UI, and session middleware exist; end-to-end email confirmation, recovery, and role-boundary tests remain required |
| Booking | Customer booking page remains a preview and does not yet create an order or persist load details |
| Provider capacity | No active service catalog entries, provider services, or approved provider applications were present at the last audit |
| Payments | No verified active processor integration or checkout flow; do not accept real payments |
| Replit | Not required for the selected architecture; Render is the preview host |
| Clerk | Not the selected auth provider; Supabase Auth is used in this codebase |
| Domain | `laundrylinkup.app` is an intended domain only; registrar and DNS ownership still require verification |

## Required architecture qualities

- Separate customer, provider, and admin permissions.
- Server-authoritative pricing and order state.
- Row-level security for customer, provider, and financial data.
- Secure payment integration with test-mode support before production.
- Versioned database migrations and automated backups.
- Automated build, lint, and authorization tests.
- Environment-based configuration with no committed secrets.
- Portable deployment independent of Replit.

## Known blockers before customer launch

1. Confirm launch ZIP-code coverage and activate the service catalog.
2. Approve and onboard providers; confirm equipment and fulfillment capacity.
3. Confirm final service definitions, pricing, fees, and provider compensation. Historical draft prices are not approved and must not be displayed as live prices.
4. Finish authenticated booking, quote calculation, order persistence, and customer notifications.
5. Obtain legal review of customer and provider loss/damage policies before publication.
6. Verify a new business-owned payment account and implement sandbox checkout, webhook verification, refunds, disputes, and payout controls.
7. Test signup, email confirmation, password recovery, RLS, customer/provider/admin permissions, and incident workflows.
8. Complete end-to-end preview testing before any separately approved production cutover.

## Safety boundary

The existing production site, Vercel project, production environment variables, legacy application, and current DNS records must remain unchanged until the replacement is tested and a separate deployment plan is approved. Domain authorization codes and payment secrets must never be committed or shared in chat.
