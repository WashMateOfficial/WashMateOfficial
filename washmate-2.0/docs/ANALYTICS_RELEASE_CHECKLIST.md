# WashMate analytics release checklist

## Services and identifiers

- Google Analytics 4 measurement ID: `G-394180G9TR` (override with `NEXT_PUBLIC_GA_MEASUREMENT_ID`).
- Google Tag Manager container: `GTM-PTWS4JTN`.
- PostHog: use the existing WashMate Default project and US ingestion host `https://us.i.posthog.com`.

## Website / Render

Confirm these Render environment variables are present on the service that serves the customer website:

- `NEXT_PUBLIC_GA_MEASUREMENT_ID=G-394180G9TR`
- `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (existing project token; do not put it in source control)
- `NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com`

The app sends GA4 page views directly using the measurement ID, and also sends custom event pushes to the existing GTM dataLayer. Verified Square payment webhooks emit best-effort PostHog `purchase` and `refund` events from the server; browser confirmation pages emit a deduplicated `purchase` event to GA4 and GTM. To prevent duplicate GA4 page views or purchases, do not configure a second GA4 Google tag in GTM for the same site unless the direct GoogleAnalytics component is removed. GTM can continue to manage other marketing pixels and tags.

## Mobile / EAS

The Expo app reads these public build-time variables:

- `EXPO_PUBLIC_POSTHOG_API_KEY` — same PostHog project token used by the website.
- `EXPO_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com`
- `EXPO_PUBLIC_WASHMATE_API_URL` — the intended API origin for the selected build channel.

Set them in the WashMate Expo project's EAS environment for the relevant development, preview, and production environments, then rebuild the app. Expo public variables are bundled into the client app; use only the PostHog project ingestion key, never a personal or organization API secret. The repository's `mobile/.env.example` is documentation for local development and does not configure EAS by itself.

## Conversion validation

Use a Square Sandbox payment before any live advertising:

1. Visit the website with GA4 DebugView open and verify `page_view`.
2. Start a booking and verify `booking_started`, `booking_service_selected`, `booking_details_completed`, `checkout_attempted`, and `checkout_started` in PostHog.
3. Complete a Sandbox payment. Only when WashMate's status endpoint returns `confirmed: true`, the confirmation page emits `purchase` with a stable `transaction_id`, value, and currency. GA4 deduplicates purchases by transaction ID.
4. Repeat on an iOS/Android build and verify PostHog screen, lifecycle, account, and purchase events.
5. Confirm failed/cancelled payments do not emit `purchase`.

Do not use real cards or enable live checkout for analytics testing. Do not send customer names, emails, phone numbers, addresses, pickup notes, card data, or raw checkout tokens to analytics.
