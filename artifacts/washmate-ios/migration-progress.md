# WashMate Mobile Readiness Worklist

**Working branch:** `expo/mobile-readiness`  
**Baseline:** `app-main`  
**Reviewed:** 2026-12-10  
**Expo account selected by project owner:** Primary  
**Purpose:** Continue the existing Expo mobile app safely without duplicating the project or changing the production backend.

## Current architecture (verified)

- The mobile app already exists at `artifacts/washmate-ios/`.
- It is an Expo Router application using Expo SDK `~54.0.37`, React Native `0.81.5`, and a WebView.
- The mobile shell loads the existing WashMate web application; it is not a native rewrite of the marketplace.
- The web application and API remain separate workspace packages: `artifacts/washmate/` and `artifacts/api-server/`.
- The native shell already includes push-notification registration, notification deep-link handling, safe-area handling, a loading/error state, Android hardware-back handling, and first-party WebView navigation checks.
- The Expo package includes `react-native-webview`, `expo-notifications`, and the required Expo Router dependencies.
- `app.json` currently has an empty Android configuration. It does not yet declare an Android application ID.
- `eas.json` defines development, preview, and production build profiles. Preview and production set `EXPO_PUBLIC_WASHMATE_URL=https://washloop.net`.
- No `extra.eas.projectId` is present in the checked-in app config, so the repository alone does not prove that this Expo app is linked to an EAS project.
- The root workspace is pnpm-based. Keep the app inside the existing workspace and do not create a second Expo project.

## Guardrails

1. Keep the current web frontend, API, database, Clerk authentication, and Stripe integrations intact.
2. Do not upgrade Expo SDK as part of this readiness pass. First make the current SDK 54 app buildable and testable.
3. Do not invent an Android package identifier, EAS project ID, credentials, production host, or secrets. Confirm ownership and values before setting them.
4. Do not change production URLs or release settings until the canonical production host is verified against the deployed app.
5. Do not change Stripe, payout, authentication, database schema, or production data as part of mobile setup.
6. Preserve the existing iOS WebView security boundary: only approved first-party hosts load in the WebView; other destinations are handed to the OS.
7. Work on this branch and use a pull request for review before merging to `app-main`.

## Worklist

### P0 — Confirm the mobile app's source-of-truth configuration

- [x] Inspect `artifacts/washmate-ios/lib/webview-routing.js`: `WASHMATE_URL` is resolved from `EXPO_PUBLIC_WASHMATE_URL` and safely defaults to `https://washloop.net`; the allowlist and origin whitelist derive from that resolved origin.
- [ ] Compare the configured WebView host with the current deployment metadata and public health endpoint.
- [x] Confirm that `EXPO_PUBLIC_WASHMATE_URL` is consumed by the app. Its resolver rejects non-HTTPS or non-origin values; the fallback is `https://washloop.net`.
- [ ] Confirm the correct Android application ID and iOS bundle identifier with the project owner before adding them to `app.json` (neither identifier is currently declared).
- [x] Project owner selected the **Primary** connected Expo account for this setup.  
- [ ] Identify the existing WashMate EAS project under Primary (or confirm none exists) before adding `extra.eas.projectId`; the app config currently contains no EAS project ID or owner field.

### Initial code correction completed on this branch

- Updated both native-to-web bridge payloads in `app/index.tsx` to send `Platform.OS` instead of the hard-coded string `ios`. This prevents Android sessions from identifying themselves to the web app as iOS. The existing import already included `Platform`; no dependency or backend change was needed.
- This change has not yet been typechecked or exercised on a device. Keep it pending verification.

### P1 — Make Android configuration explicit

- [ ] Add the confirmed Android package identifier to `app.json`.
- [ ] Review Android notification permission/channel behavior and Expo notification configuration.
- [ ] Verify Android WebView behavior, first-party URL allowlisting, external-link handoff, cookies, and login persistence.
- [ ] Verify Android hardware-back behavior, safe-area/layout behavior, splash screen, and error/retry state.
- [ ] Confirm notification credentials and Android push delivery before claiming push support is production-ready.

### P2 — Build and test without changing production services

- [ ] Run the workspace typecheck and the existing mobile routing tests.
- [ ] Run Expo SDK 54 diagnostics and export/build checks from `artifacts/washmate-ios`.
- [ ] Build an internal Android artifact after the Android identifier and EAS project are confirmed.
- [ ] Build an internal iOS artifact and verify the current release host.
- [ ] Test sign-in/session continuity, logout and device reuse, order navigation, notification cold-start and warm-start deep links, and external links on real devices or supported simulators.
- [ ] Record test results and blockers here before requesting a production release.

### P3 — Resolve the existing mobile launch blocker

The repository's `launch_readiness.md` review reports that the iOS WebView was configured to load a Replit hostname that returned HTTP 404 during that review. It identifies this as a launch blocker if iOS is in scope.

- [ ] Re-check the current canonical host and health endpoint.
- [ ] Update the URL and allowlist together only after the correct host is verified.
- [ ] Add or update tests proving the configured host is allowed and untrusted hosts are rejected.
- [ ] Confirm the WebView is loading the intended production WashMate site in a release build.

### P4 — App Store / Play release preparation

- [ ] Confirm app name, bundle identifier, Android package identifier, icons, splash assets, privacy disclosures, support URL, and store ownership.
- [ ] Confirm production EAS credentials and push credentials.
- [ ] Complete iOS and Android internal testing before store submission.
- [ ] Keep release submission out of scope until the mobile smoke tests pass and the wider marketplace launch blockers in `launch_readiness.md` are resolved or explicitly excluded from the release scope.

## Known wider launch risks (not solved by Expo setup)

The existing `launch_readiness.md` review marks WashMate as **NO-GO for a general public marketplace launch** and identifies financial payout reconciliation, Connect-account provisioning concurrency, washer background-check completion, Stripe Terms acceptance evidence, and production readiness as separate launch gates. Expo setup does not resolve those issues. Re-review their current status before any public launch.

## Completion definition

The mobile setup is ready for internal testing when:

- the existing Expo app passes typecheck and routing tests;
- iOS and Android have explicit, verified application identifiers and correct canonical web origins;
- internal builds can be produced for both platforms from the intended EAS project;
- authentication, WebView navigation, order flows, and push/deep-link behavior pass device testing; and
- no production backend, financial, or authentication behavior was changed as a side effect of mobile setup.
