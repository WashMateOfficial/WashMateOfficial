# Architecture Decisions — WashMate 2.0

## Selected application foundation

- **Framework:** Next.js 15 App Router.
- **Language:** TypeScript with strict type checking.
- **UI:** React 19 and project-owned CSS (no UI framework lock-in).
- **Runtime:** Node.js 20 or later.
- **Source control:** GitHub; all new work stays on `washmate-2.0-foundation`.
- **Preview hosting:** Render Node.js web service, defined in the repository-root `render.yaml` Blueprint.
- **Preview service:** `washmate-2-0-preview`, built from the `washmate-2.0` subdirectory on `washmate-2.0-foundation`.
- **Backend decision:** Supabase selected for PostgreSQL database and authentication; project connection and credential setup still pending.
- **Production hosting/domain:** No cutover selected or authorized. Keep the existing production site and DNS unchanged.
- **Payments:** Not selected pending verified business account access.

## Why this architecture

The application shell is a conventional, portable Next.js project. Render hosts the isolated preview; Supabase supplies the database and authentication. This keeps the frontend portable and avoids dependence on Replit. The preview is not an automatic replacement for the current production site.

## Required architecture qualities

- Clear separation between customer, provider, and admin permissions.
- Server-authoritative pricing and order state.
- Row-level security for customer and provider data.
- Secure payment integration with test-mode support.
- Database migrations and automated backups.
- Automated tests and continuous integration.
- Environment-based configuration with no committed secrets.
- Portable deployment that does not depend on one coding workspace.

## Current implementation boundary

The UI is still a frontend prototype. A first Supabase migration has been committed under `supabase/migrations`; it defines profiles, washer applications, orders, order events, and training records with row-level security. It has not yet been applied to a connected Supabase project. Signup, sessions, order writes, provider review/dispatch, and training enforcement are not live.

## Decisions and status

| Decision | Status |
|---|---|
| Source control | GitHub connected |
| Development workspace | Local Node.js / any compatible workspace; Replit not required |
| Frontend framework | Next.js 15 + React 19 + TypeScript |
| Preview hosting | Render service configured; latest branch commit still awaiting verified deployment |
| Backend | Supabase selected; connector/project setup pending |
| Authentication | Supabase Auth selected; implementation pending |
| Database | Supabase Postgres selected; initial migration committed, not applied |
| Payments | Undecided pending verified business account |
| Domain | `laundrylinkup.app` selected as intended domain; registrar/DNS access and ownership transfer status still to be verified |
| Deployment | Preview only; no production DNS or service changes authorized |

## Safety boundary

The existing WashMate production site, Vercel project, production environment variables, legacy application, and current DNS records must remain unchanged until the replacement is tested and a separate deployment plan is approved. The domain authorization code is sensitive and must not be committed or shared in chat. An EPP transfer code is for registrar transfer; it is not a substitute for DNS access.
