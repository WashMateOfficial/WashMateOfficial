# Architecture Decisions — WashMate 2.0

## Current status

No final stack has been selected. Choose technology only after validating maintainability, cost, security, deployment portability, and the ability to work without Replit.

## Required architecture qualities

- Source-controlled and reproducible local development.
- Clear separation between customer, provider, and admin permissions.
- Server-authoritative pricing and order state.
- Secure payment integration with test-mode support.
- Database migrations and automated backups.
- Automated tests and continuous integration.
- Environment-based configuration with no committed secrets.
- Portable deployment that does not depend on one coding workspace.

## Initial decision record

| Decision | Status |
|---|---|
| Source control | GitHub repository already connected |
| Development workspace | Replit not required |
| Production hosting | Undecided; existing production must remain untouched |
| Authentication | Undecided; evaluate before implementation |
| Database | Undecided; evaluate before implementation |
| Payments | Undecided pending verified business account |
| Deployment | Undecided; no production changes authorized |

## Safety boundary

The existing WashMate production site, Vercel project, production environment variables, and legacy application must remain unchanged until a replacement is tested and a separate deployment plan is approved.
