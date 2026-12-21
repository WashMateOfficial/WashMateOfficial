# WashMate address suggestions setup

WashMate's profile setup can offer Google Places Autocomplete suggestions biased toward the Kansas City launch area. The bias is not a hard geographic restriction; customers and washers can still enter a valid address elsewhere in the configured service area.

## Required configuration

1. In the Google Cloud project used for WashMate, enable **Places API (New)** and configure billing.
2. Create a server-side API key restricted to Places API (New). Restrict the key by server IP where the hosting platform provides stable outbound IPs.
3. Add the key to the API server environment as `GOOGLE_PLACES_API_KEY`.
4. Keep the key server-side. Do not add it to Vite variables, mobile app configuration, source control, or customer-visible HTML.

The API reads only the variable name `GOOGLE_PLACES_API_KEY`; the value is never logged or returned to clients.

## Fallback behavior

If the key is missing or Google Places is unavailable, profile setup continues to accept a manually entered address. The address suggestions endpoint returns a service-unavailable response and does not block signup or profile completion.

Suggestions are biased toward central Kansas City (50 km radius) and limited to US results. This is a ranking preference, not a service-area eligibility check.
