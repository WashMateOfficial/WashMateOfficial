# Architecture Decisions — WashMate 2.0

## Selected application foundation

- **Framework:** Next.js 15 App Router.
- **Language:** TypeScript with strict type checking.
- **UI:** React 19 and project-owned CSS.
- **Runtime:** Node.js.
- **Source control:** GitHub repository `WashMateOfficial/WashMateOfficial`; development work is based on `washmate-2.0-foundation` and reviewed through pull requests.
- **Preview and hosting target:** Vercel, using the `washmate-2.0` directory as the application root. The new Vercel project has not yet been created.
- **Backend:** Existing WashMate Supabase project for PostgreSQL, Supabase Auth, and Row Level Security. Confirm the exact project and environment before configuring any deployment.
- **Payments:** Stripe integration in sandbox/test mode only for preview validation. Do not configure live payment credentials or enable live charges or payouts.
- **Customer-facing domain:** `washloop.net` is the intended domain. Do not attach it, change DNS, or redirect traffic until the new preview passes acceptance testing and a separate cutover is approved.
- **Legacy systems:** Preserve the existing Vercel project, legacy application, production credentials, and DNS unchanged during preparation.

## Deployment configuration

The Next.js application is located at `washmate-2.0` and has its own `package.json`. The repository root is a separate pnpm workspace with a root `preinstall` guard. Configure the new Vercel project with:

- **Root Directory:** `washmate-2.0`
- **Framework Preset:** Next.js
- **Build Command:** `npm run build` (or the framework default)
- **Install Command:** Allow Vercel to detect the package manager from the app directory; do not run the repository-root pnpm workspace install from this app root.
- **Output Directory:** Leave the Next.js default; do not override it with a static output directory.

The app directory currently has no committed npm or pnpm lockfile. Validate dependency installation and a clean production build before creating the Vercel project. Do not add a lockfile or change dependency versions as part of documentation-only preparation.

## Current verified preparation state

| Area | State |
|---|---|
| GitHub source | `WashMateOfficial/WashMateOfficial`, branch `washmate-2.0-foundation` |
| Application root | `washmate-2.0` |
| Framework | Next.js 15.5.29, React 19, TypeScript |
| Backend | Supabase client and server integration are present in the application |
| Payments | Stripe sandbox integration and test-only configuration are present; live payment activation is not authorized |
| Vercel | New project creation is blocked until the existing Vercel team billing issue is resolved |
| Preview deployment | No new Vercel preview deployment has been created |
| Domain | `washloop.net` is the intended future domain; no domain or DNS changes are authorized |
| Validation | Existing GitHub validation workflows were green at the last recorded review; rerun them for this preparation branch |
| Database | Do not infer migration completion from files in GitHub; inspect the intended Supabase project's migration history before any migration work |

## Environment and security requirements

- Use a dedicated non-production Supabase environment for preview testing wherever available. Verify its project reference before adding credentials.
- Configure only the Supabase URL and publishable/anon key required by the client, plus server-only credentials required by server routes.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, Stripe secret keys, webhook signing secrets, Resend API keys, and dispatch secrets server-side. Never commit or expose them through `NEXT_PUBLIC_*` variables.
- Use Stripe test-mode keys and test webhook signing secrets in preview. Keep all live Stripe keys out of preview.
- Set `NEXT_PUBLIC_SITE_URL` to the actual Vercel preview origin for preview deployments. Change it to `https://washloop.net` only after the domain is attached and verified in a separately approved cutover.
- Keep authentication redirect and email callback URLs aligned with the active preview origin; do not remove existing production callback URLs during preparation.
- Keep customer, washer, and admin authorization enforced server-side and by database RLS.

## Known launch and acceptance requirements

1. Confirm the correct Supabase project and separate preview credentials.
2. Verify Supabase Auth email, redirect, recovery, and leaked-password protection settings.
3. Reconcile the live database migration history with the repository before applying any migration; do not replay migration files blindly.
4. Verify customer, washer, and admin role boundaries and RLS using separate test accounts.
5. Verify service-area eligibility and that an eligible, verified, available washer is required before checkout can proceed.
6. Verify customer booking, assignment, secure checkout, saved payment method behavior, webhook reconciliation, and order status progression in sandbox.
7. Verify washer earnings and the delayed transfer policy: the washer's 80% service share is held until completion is confirmed; distance fees and tips follow the approved separate pass-through policy.
8. Verify refunds, disputes, idempotency, and audit history in sandbox.
9. Review tax handling and owner-approved pricing before any live checkout.
10. Complete end-to-end preview acceptance before any production cutover.

## Safety boundary

This preparation branch must not change production database records, production environment variables, live payment settings, the legacy website, DNS, or customer traffic. Do not merge to the foundation branch, deploy production, activate live payments, or attach `washloop.net` without separate explicit approval. Never commit secrets, domain authorization codes, customer data, or provider identity documents.
