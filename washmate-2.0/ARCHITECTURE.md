# Architecture Decisions — WashMate 2.0

## Selected application foundation

- **Framework:** Next.js 15 App Router.
- **Language:** TypeScript with strict type checking.
- **UI:** React 19 and project-owned CSS (no UI framework lock-in).
- **Runtime:** Node.js 20 or later.
- **Source control:** GitHub; all new work stays on `washmate-2.0-foundation`.
- **Hosting, authentication, database, and payment provider:** Not selected yet. These require a separate evaluation and verified account access before integration.

## Why this starting point

The application shell is a conventional, portable Next.js project that can be run locally and deployed to multiple supported hosts. It does not depend on Replit, a production database, or any payment credentials.

## Required architecture qualities

- Clear separation between customer, provider, and admin permissions.
- Server-authoritative pricing and order state.
- Secure payment integration with test-mode support.
- Database migrations and automated backups.
- Automated tests and continuous integration.
- Environment-based configuration with no committed secrets.
- Portable deployment that does not depend on one coding workspace.

## Current implementation boundary

The first UI is a frontend prototype only. The ZIP field and service cards are demonstration interactions; they do not yet check live service coverage, create accounts, submit orders, or charge payments. Those capabilities will be added only with a selected backend and verified configuration.

## Decisions still open

| Decision | Status |
|---|---|
| Source control | GitHub connected |
| Development workspace | Local Node.js / any compatible workspace; Replit not required |
| Frontend framework | Next.js 15 + React 19 + TypeScript |
| Production hosting | Undecided; existing production must remain untouched |
| Authentication | Undecided |
| Database | Undecided |
| Payments | Undecided pending verified business account |
| Deployment | Undecided; no production changes authorized |

## Safety boundary

The existing WashMate production site, Vercel project, production environment variables, and legacy application must remain unchanged until a replacement is tested and a separate deployment plan is approved.
