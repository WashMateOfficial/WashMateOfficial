# WashMate iOS / TestFlight implementation status

Updated: 2026-12-10
Branch: `washmate-2.0-foundation`
App location: `washmate-2.0/mobile/`

## Completed in this development branch

- Added a separate native Expo / React Native customer app foundation.
- Added Expo Router navigation and initial Home, Booking Preview, Orders Preview, and Account Preview screens.
- Added an Expo SecureStore-backed Supabase client scaffold using only public client configuration.
- Pointed the example Supabase URL at the existing WashMate project: `nloqshcqimmcxobrmepo`.
- Added EAS build profiles for development, internal preview distribution, and production.
- Added setup instructions and a visible test-mode notice. The preview screens do not create orders or charge customers.
- Selected the stable Expo SDK 58 line rather than the just-released SDK 59, to avoid basing the first TestFlight foundation on a release published only one day ago. Revisit SDK 59 after its packages and build tooling mature.

## Apple account treatment

The owner currently operates WashMate under their own name and believes the Apple Developer membership is Individual. The app can be built and tested under that membership. The seller display on the App Store will use the account holder's personal legal name unless Apple later approves conversion to an eligible Organization membership.

The app's display name remains WashMate. Current bundle identifier `com.washmate.customer` is provisional and must be checked for availability in the Apple Developer / App Store Connect account before the first signed build.

## Owner-assisted setup still required

These steps require the account holder's own sign-in and authorization; do not ask for passwords, MFA codes, private signing certificates, or API secrets in chat.

1. Confirm the exact Individual membership holder name in the Apple Developer account.
2. Create the WashMate app record in App Store Connect using the confirmed available bundle identifier.
3. Sign in to an Expo account and initialize/link the EAS project from this mobile directory.
4. Add the existing Supabase URL and public publishable key to Expo's staging environment. Never add a service-role key to the mobile app.
5. Install dependencies, run `npx expo install --fix`, `npx expo-doctor`, and TypeScript checks; commit the generated lockfile.
6. Add the approved WashMate app icon, launch artwork, support URL, privacy disclosures, and required App Store metadata.
7. Create an internal preview build and install it on a real iPhone.
8. Test authentication, email confirmation, recovery, service-area checks, booking, order status, and role boundaries against staging before inviting external testers.

## Not yet implemented / not enabled

- Real authentication screens and verified mobile auth/recovery flow.
- Service-area lookup, quote calculation, booking submission, provider capacity checks, or order persistence.
- Push notifications, customer support workflow, and crash/analytics instrumentation.
- App icon, launch screen, privacy manifest/disclosures, App Store listing, signed iOS build, or TestFlight upload.
- Live payments or payouts.

## Release boundaries

- Keep all work on `washmate-2.0-foundation`.
- Do not merge to the production branch or deploy a public release without separate owner approval.
- Do not activate live payment processing or accept paid bookings until fulfillment capacity, pricing, terms, refunds, webhooks, and support are verified.
