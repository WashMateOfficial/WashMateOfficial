# WashMate — iOS, TestFlight, Paid Pilot & Funding Roadmap

Status: planning baseline  
Target branch: `washmate-2.0-foundation`  
Production boundary: no production deploy, domain change, payment activation, or merge without separate owner approval.

## Outcomes

1. A stable staging website for guided customer and provider testing.
2. A real iPhone app distributed through TestFlight, then submitted to the App Store.
3. A controlled, paid customer pilot once fulfillment, pricing, support, and payment controls are ready.
4. A funding and partnership pipeline for grants, accelerators, institutional pilots, and paid proof-of-concept work.

## Architecture decision

Keep the existing Next.js website and Supabase project as the shared platform. Build a dedicated iOS client using React Native with Expo and EAS Build, connecting to the same Supabase backend through secure, role-scoped APIs and policies. Share business rules at the backend; do not duplicate pricing, authorization, or order-state logic in the app. Avoid shipping a thin website wrapper as the iOS product.

The iOS app should initially cover the customer journey: account creation/sign-in, service-area check, service selection, quote, pickup/delivery scheduling, order status, notifications, and support. Provider and admin workflows can remain web-first until the customer pilot proves demand.

## Workstreams and gates

### A. Staging website and structured beta

- Keep Render preview isolated from production.
- Add a visible beta label and clear test-mode messaging.
- Use synthetic test accounts and fixtures only; never put real customer/payment data in fixtures.
- Add a tester feedback route/form and a simple issue triage process.
- Test account creation, confirmation, recovery, role boundaries, address/service-area checks, quote calculation, order submission, and cancellation.
- Do not advertise live booking until the booking path writes valid orders and an approved provider can fulfill them.

### B. iOS app and TestFlight

1. Confirm the Apple Account holder and business enrollment identity.
2. Enroll in the Apple Developer Program (currently USD $99/year; verify fee at enrollment).
3. Create the Expo app shell, bundle identifier, app icon, launch screen, privacy manifest/data disclosures, and environment separation.
4. Connect the app to the existing Supabase project using only public client configuration; never embed service-role keys.
5. Implement and test the customer flows against staging.
6. Run device testing on real iPhones and supported iOS versions.
7. Upload builds through EAS to App Store Connect.
8. Start with internal TestFlight testers; then submit the first external build for TestFlight App Review and invite a limited external cohort.
9. Collect crash reports, feedback, completion rates, and task failures; fix blockers before expanding.
10. Prepare App Store metadata, privacy disclosures, support URL, review notes, demo account, screenshots, and final review submission.

TestFlight builds expire after 90 days. Apple currently allows up to 100 internal testers and 10,000 external testers; the first external build is reviewed before external testing. Keep tester recruitment voluntary and do not pay for App Store ratings or reviews.

### C. Revenue-ready customer pilot

Do not take real customer payments until all of these gates pass:

- Confirm launch ZIP codes and actual provider capacity.
- Approve service definitions, turnaround windows, item exclusions, and customer pricing.
- Approve provider compensation, platform commission, pickup/delivery fees, and cancellation/refund rules.
- Have an active, verified business-owned payment processor account; use sandbox mode until the payment flow and webhooks pass tests.
- Ensure server-calculated totals, idempotent payment webhooks, refunds, support escalation, and order audit trails.
- Confirm provider agreements, customer terms, privacy notice, and loss/damage policy with qualified counsel.
- Complete end-to-end tests using separate customer, provider, and administrator accounts.
- Start with a small, capacity-limited paid pilot and transparent service availability. Do not promise fulfillment outside approved ZIP codes.

Revenue model to validate: customer service charge + approved pickup/delivery and add-on fees; subtract provider compensation, processor fees, refunds/credits, and operating costs. Track contribution margin per completed order rather than gross sales alone.

### D. Paid testing, funding, and partnership pipeline

Pursue these as distinct opportunities; none is guaranteed income:

- Paid proof-of-concept or pilot contracts with property managers, apartment communities, employers, universities, senior-living operators, and other organizations that may sponsor laundry services for a defined group.
- Local startup competitions and non-dilutive grants.
- Accelerators and founder programs that provide capital, customer introductions, or commercialization support.
- Laundry operators and laundromats as pilot/fulfillment partners.
- Customer discovery interviews and a waitlist to establish evidence of demand.

Prepare a concise application/pitch packet: problem, target customer, service area, product demo, customer discovery evidence, pilot design, unit economics, operating plan, team/founder story, funding use, and measurable outcomes. Do not represent beta participation as paid employment or promise incentives that violate platform rules.

Initial Kansas City-area leads to investigate (eligibility and current application windows must be rechecked before applying):
- LaunchKC grants competition: https://www.launchkc.org/competition/
- ScaleUP! KC: https://sbdc.umkc.edu/scaleup-kc/
- KCSourceLink funding and growth opportunities: https://www.kcsourcelink.com/

## Current blockers inherited from the platform audit

- Booking page is still a preview and does not yet create a complete customer order.
- No approved/active provider services or operational provider capacity were verified.
- Final pricing and launch ZIP codes are not approved.
- Payment checkout/payouts remain disabled; no verified active business-owned processor account was confirmed.
- Customer loss/damage policy is a draft requiring legal review.
- Supabase leaked-password protection remains disabled and must be enabled in Auth settings.
- Authentication, recovery, role permissions, and end-to-end RLS behavior still need separate-account testing.

## Owner decisions required before live revenue

1. Legal business name/entity and the Apple Developer account holder (individual or organization).
2. Approved launch ZIP codes and operating/fulfillment model.
3. Approved prices and provider compensation.
4. Active business-owned payment processor account.
5. Final customer/provider terms and support/refund policies.

## Definition of ready

- Website and iOS app use the same staging backend and pass role/security tests.
- TestFlight cohort completes core customer tasks without critical defects.
- At least one approved fulfillment path exists for each advertised service and ZIP code.
- Real payments are enabled only after sandbox checkout, webhooks, refunds, and support workflows pass.
- Pilot size is capped to verified operating capacity.
- Production release remains a separately approved change.
