# WashMate iOS app

Native customer app foundation using Expo, React Native, Expo Router, and the existing WashMate Supabase backend.

## Current status

The app includes customer email/password sign-in and signup screens, secure persisted sessions, customer profile display, sign-out, and a deep-link email confirmation handler. Booking, service-area validation, server-side order creation, notifications, and payments are not enabled. The app does not create orders or charge customers.

## Requirements

- Node.js 22.13+ (SDK 58 toolchain baseline)
- npm
- An Expo account for EAS builds
- The existing WashMate Supabase project: `nloqshcqimmcxobrmepo`
- Apple Developer account and App Store Connect access for iOS distribution

## Setup

1. Copy `.env.example` to `.env`.
2. Set `EXPO_PUBLIC_SUPABASE_URL` to the existing project URL and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to its public publishable key. Never use a service-role key in the mobile app.
3. Set `EXPO_PUBLIC_POSTHOG_API_KEY` and `EXPO_PUBLIC_POSTHOG_HOST` to the WashMate PostHog project's client token and host. Use the same PostHog project as the website. Analytics stays disabled when the token is blank.
4. In Supabase Authentication URL configuration, add `washmate://auth/callback` to the allowed redirect URLs. Do not change the existing production redirect URLs.
5. Confirm email confirmation is enabled and the signup email template redirects to the supplied `emailRedirectTo` URL.
6. Run `npm install`.
7. Run `npx expo install --fix` to align native package versions with the installed Expo SDK.
8. Run `npx expo-doctor`.
9. Run `npx expo start` for local development.

## Authentication notes

- Signup sends `full_name` as user metadata. The existing database signup trigger is responsible for creating the customer profile.
- The mobile app never accepts a role from the user; new accounts remain customer accounts.
- Session data is persisted using Expo SecureStore.
- Email confirmation returns through the `washmate://auth/callback` deep link.
- Password recovery UI and flow are not yet implemented.

## EAS / TestFlight

- Run `npx eas-cli login` and `npx eas-cli init` after the project owner signs in to the Expo account.
- Confirm the iOS bundle identifier `com.washmate.customer` is available before creating the App Store Connect record. Change it in `app.json` if it is already claimed.
- Use the `preview` build profile for internal TestFlight preparation. Apple signing and App Store Connect submission require the account holder's authorization.
- Do not use the `production` profile until the owner separately approves production release.

## Apple seller identity

The current Apple Developer membership is believed to be an Individual account. The App Store seller display will therefore use the account holder's personal legal name, not a separate WashMate company name. The app's customer-facing name remains WashMate.

## Analytics

- Google Analytics for the native iOS app requires the existing WashMate Firebase project to be confirmed and its native app configuration files (`GoogleService-Info.plist` and Android `google-services.json`, if Android is enabled). Do not create a second Firebase project or guess configuration values. Once confirmed, add Firebase Analytics through the Expo native build configuration; it will not run in Expo Go without a compatible native build.

- Website and mobile app share one PostHog project so anonymous activity can be associated with the same Supabase user ID after sign-in.
- Tracked events include screen/page views, signup steps, sign-in/sign-out, booking start, service selection, and opening the booking review.
- Analytics events never include email, phone, name, street address, ZIP code, password, access token, pickup notes, or payment details.
- Autocapture, touch capture, session replay, and session recordings are disabled. Mobile screen views are recorded by route name only.
- PostHog is disabled until its public project token is configured. Do not put a PostHog personal API key or any Supabase service-role key in app environment variables.
