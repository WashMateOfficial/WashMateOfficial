# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- Preserve the existing production site and legacy application while the replacement is developed.
- Keep all new work on the `washmate-2.0-foundation` branch until reviewed and explicitly approved.
- Do not require Replit.
- Keep source code in GitHub and document setup so the project can be moved between development environments.
- Use test-mode payment credentials only during development.
- Never commit secrets, API keys, passwords, customer data, or provider identity documents.

## Product direction

WashMate is a two-sided laundry marketplace serving customers and laundry service providers, with an administrative control surface.

Initial intended market: Greater Kansas City, Missouri and Kansas. Exact launch ZIP codes must be confirmed before accepting orders.

## Initial MVP scope

1. Customer account and address management.
2. Service selection and transparent quote.
3. Pickup/delivery scheduling and order status.
4. Provider onboarding, availability, job acceptance, and earnings view.
5. Admin tools for service areas, pricing, orders, providers, refunds, and support.
6. Secure checkout and payment status handling.
7. Operational notifications and basic audit trail.

## Not in scope for the first milestone

- Live payment processing.
- Production deployment or DNS changes.
- Changes to the existing WashMate production website.
- Importing unverified legacy customer or payment data.

## Project documents

- [Product plan](PRODUCT_PLAN.md)
- [Architecture decisions](ARCHITECTURE.md)
- [Build milestones](MILESTONES.md)

## Status

Foundation branch created. Product and technical decisions are being documented before implementation.
