# WashMate 2.0 — Product Plan

## 1. Purpose

Build a dependable laundry marketplace that connects customers who need laundry services with vetted providers who can fulfill those services.

## 2. User roles

### Customer
- Create and manage an account.
- Save pickup and delivery addresses.
- Select services and options.
- See a quote before placing an order.
- Choose an available pickup/delivery window.
- Pay securely.
- Track order status and contact support.

### Laundry provider
- Apply and submit required onboarding information.
- Set service area and availability.
- View and accept eligible jobs.
- Update job milestones.
- View completed work and earnings.

### Administrator
- Review and approve providers.
- Configure service areas, services, pricing, and fees.
- Monitor and manage orders.
- Handle cancellations, refunds, disputes, and support.
- Review operational and financial reporting.

## 3. Initial service concepts

- Wash & Fold.
- Bedding & Bulky Items.
- Special Care.

Service descriptions, exclusions, turnaround promises, and pricing must be confirmed before implementation is treated as final.

## 4. Geography

Initial intended market: Greater Kansas City, Missouri and Kansas.

Do not assume every ZIP code is serviceable. Admin-configurable ZIP-code coverage and a pre-check at booking are required.

## 5. Fulfillment models

Support configurable fulfillment arrangements:
- Provider-managed pickup and delivery.
- WashMate-managed pickup and delivery.

The exact operational model, responsibility boundaries, and fees must be confirmed before launch.

## 6. Revenue model

Support configurable:
- Customer service prices.
- Pickup/delivery fees.
- Add-on fees.
- Provider compensation as a percentage, fixed amount, or configured combination.
- Platform commission.

Do not hard-code business economics into UI components. The server must calculate and persist authoritative order totals and provider earnings.

A prior project handoff recorded draft load pricing of $25 (small / 1 bag), $35 (medium / 2 bags), and $45 (large / 3+ bags), with +$10 extra folding, +$15 heavily soiled, and $0 pickup. These are historical reference values only and must be explicitly reconfirmed before use.

## 7. Payments and trust

- Use a supported payment processor with a verified business-owned account.
- Develop in sandbox/test mode only.
- Never place secret keys in source control.
- Create checkout sessions from server-calculated order totals, never client-supplied prices.
- Verify payment webhooks and make event processing idempotent.
- Define cancellation, refund, chargeback, and provider payout policies before launch.
- Do not reuse closed or unverifiable legacy payment accounts.

## 8. Security and privacy

- Use role-based authorization for customer, provider, and administrator capabilities.
- Validate all inputs server-side.
- Store only necessary personal information.
- Keep secrets in environment configuration, not repository files.
- Do not place real customer records, payment data, identity documents, or credentials in development fixtures.
- Log security-sensitive administrative actions.

## 9. MVP acceptance criteria

- A customer can register, configure an address, obtain a server-calculated quote, and submit an order.
- A customer can complete a test-mode checkout and see accurate payment status.
- An approved provider can see and accept eligible work and update its status.
- An administrator can configure service coverage and pricing and manage providers and orders.
- Unauthorized roles cannot access restricted data or actions.
- Automated tests cover pricing, authorization, order state transitions, and payment webhook behavior.
- Production deployment remains separate and requires explicit approval.

## 10. Decisions still requiring owner confirmation

- Final brand presentation and tagline.
- Exact launch ZIP codes.
- Final service definitions and pricing.
- Provider eligibility and verification requirements.
- Pickup/delivery operating model.
- Provider commission and payout rules.
- Cancellation, refund, and service recovery policies.
- Required customer and provider notifications.
