# WashMate Maps Integration

## Implemented in the frontend preview

- Shared `MapLinks` component builds destination directions links for Google Maps and Apple Maps from a user-entered address.
- Customer booking page assembles the pickup address from street, unit, city, state, and ZIP fields and presents a map preview so the customer can check the destination.
- Washer application page includes a manual pickup-destination preview. A washer can enter a supplied address and open it in Google Maps or Apple Maps.
- Links open in a new tab/app context and use URL-encoded destination text. No API key is required for these map deep links.

## Not yet implemented

The current app is a frontend preview and has no authenticated order dispatch, persistent customer/order database, geocoding/validation service, or notification system. Therefore:
- Washer destination entry is manual; it is not yet populated from a real assigned order.
- Customer map preview is not proof that the address has been geocoded or validated.
- No pickup confirmation, live driver location, ETA, route tracking, or SMS/email notification is sent.
- The map links do not embed an interactive map in WashMate; they hand off to the customer's installed map app or browser.

## Production integration requirements

1. Persist normalized customer pickup addresses on the order record.
2. Validate and geocode the address before confirming an order; surface ambiguous or incomplete addresses for customer correction.
3. Store a canonical formatted address and coordinates (latitude/longitude) with the order.
4. On assignment, expose only the pickup information needed by that washer and provide one-tap Google Maps and Apple Maps directions using the stored coordinates, with the formatted address as a fallback.
5. Send the customer an order confirmation containing the confirmed pickup address, pickup window, and any access notes. Avoid sending gate codes or sensitive access details to parties who do not need them.
6. Notify the customer if the pickup address or window changes and require confirmation for material changes.
7. If live location sharing or ETAs are added, obtain appropriate consent and clearly show when location sharing is active.
8. Test apartment/unit formatting, ZIP code accuracy, rural addresses, address corrections, iOS app handoff, Android app handoff, and browser fallback.

## Important distinction

The current implementation is map-app handoff via destination links, not a Google Maps Platform or MapKit SDK integration. Embedded maps, Places autocomplete, geocoding, route matrices, and live tracking require a separate product and privacy/security decision.
