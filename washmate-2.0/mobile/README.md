# WashMate iOS app

Native customer app foundation using Expo, React Native, Expo Router, and the existing WashMate Supabase backend.

## Current status

This is a navigation and visual foundation for staging/TestFlight work. Booking, authentication screens, service-area validation, order creation, notifications, and payments are not yet enabled. The preview clearly identifies itself as test mode and does not create orders or charge customers.

## Requirements

- Node.js 22.13+ (SDK 58 toolchain baseline)
- npm
- An Expo account for EAS builds
- The existing WashMate Supabase project: `nloqshcqimmcxobrmepo`
- Apple Developer account and App Store Connect access for iOS distribution

## Setup

1. Copy `.env.example` to `.env`.
2. Set `EXPO_PUBLIC_SUPABASE_URL` to the existing project URL and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to its public publishable key. Never use a service-role key in the mobile app.
3. Run `npm install`.
4. Run `npx expo install --fix` to align native package versions with the installed Expo SDK.
5. Run `npx expo-doctor`.
6. Run `npx expo start` for local development.

## EAS / TestFlight

- Run `npx eas-cli login` and `npx eas-cli init` after the project owner signs in to the Expo account.
- Confirm the iOS bundle identifier `com.washmate.customer` is available before creating the App Store Connect record. Change it in `app.json` if it is already claimed.
- Use the `preview` build profile for internal TestFlight preparation. Apple signing and App Store Connect submission require the account holder's authorization.
- Do not use the `production` profile until the owner separately approves production release.

## Apple seller identity

The current Apple Developer membership is believed to be an Individual account. The App Store seller display will therefore use the account holder's personal legal name, not a separate WashMate company name. The app's customer-facing name remains WashMate.
