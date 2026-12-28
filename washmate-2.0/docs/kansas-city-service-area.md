# Kansas City launch service area

WashMate service eligibility is determined by an explicit ZIP-code allowlist, not by state alone or a broad ZIP prefix.

- Configure `WASHMATE_SERVICE_AREA_ZIPS` as a comma-separated list of five-digit residential delivery ZIP codes.
- Use the Kansas City, MO-KS Metropolitan Statistical Area (CBSA 28140) as the geographic source boundary (14 counties across Kansas and Missouri).
- Exclude PO Box and unique-use ZIP codes that do not serve residential pickup addresses.
- The allowlist is enforced when a customer saves or updates an address and again immediately before an order is created.
- The check fails closed if the allowlist is missing, malformed, or empty. Do not enable customer ordering until the approved list is populated and tested.

## Distance fees are a separate calculation

ZIP eligibility only answers whether WashMate serves the address. It must not determine the delivery fee.

The current checkout/order pricing path still contains the existing flat delivery-fee assumption. Replace that separately with a road-route distance calculation once the route provider, route origin/destination policy, base fee, and per-mile rate are approved. Do not present ZIP distance or straight-line distance as driving mileage, and do not silently substitute a guessed rate. Until route pricing is implemented and tested, keep live checkout disabled.
