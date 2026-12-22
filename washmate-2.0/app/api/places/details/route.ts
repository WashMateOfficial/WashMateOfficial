import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AddressComponent = { longText?: string; shortText?: string; types?: string[] };

function component(components: AddressComponent[], type: string) {
  return components.find((item) => item.types?.includes(type));
}

export async function GET(request: Request) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Address suggestions are not configured yet." }, { status: 503 });
  }

  const url = new URL(request.url);
  const placeId = url.searchParams.get("placeId")?.trim() ?? "";
  const sessionToken = url.searchParams.get("sessionToken")?.trim() ?? "";
  if (!placeId || placeId.length > 200 || !/^[A-Za-z0-9_-]+$/.test(placeId) || !sessionToken || sessionToken.length > 128) {
    return NextResponse.json({ error: "Choose a valid address suggestion." }, { status: 400 });
  }

  try {
    const googleResponse = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(sessionToken)}`,
      {
        headers: {
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "id,formattedAddress,addressComponents,location",
        },
        cache: "no-store",
      },
    );

    if (!googleResponse.ok) {
      const detail = await googleResponse.text();
      console.error("Google Place details request failed:", googleResponse.status, detail.slice(0, 400));
      return NextResponse.json({ error: "We could not verify that address selection. Please choose it again." }, { status: 502 });
    }

    const place = await googleResponse.json();
    const components: AddressComponent[] = Array.isArray(place.addressComponents) ? place.addressComponents : [];
    const streetNumber = component(components, "street_number")?.longText ?? "";
    const route = component(components, "route")?.longText ?? "";
    const subpremise = component(components, "subpremise")?.longText ?? "";
    const city = component(components, "locality")?.longText
      ?? component(components, "postal_town")?.longText
      ?? component(components, "sublocality_level_1")?.longText
      ?? "";
    const state = component(components, "administrative_area_level_1");
    const postalCode = component(components, "postal_code")?.longText ?? "";
    const zip = postalCode.match(/^\\d{5}/)?.[0] ?? "";
    const country = component(components, "country")?.shortText ?? "";

    if (country !== "US" || !streetNumber || !route || !city || !state?.shortText || !zip) {
      return NextResponse.json({ error: "Choose a complete U.S. street address with a city, state, and ZIP code." }, { status: 422 });
    }

    return NextResponse.json({
      placeId: place.id ?? placeId,
      formattedAddress: place.formattedAddress ?? "",
      address: `${streetNumber} ${route}`.trim(),
      unit: subpremise,
      city,
      state: state.shortText,
      stateName: state.longText ?? state.shortText,
      zip,
      latitude: typeof place.location?.latitude === "number" ? place.location.latitude : null,
      longitude: typeof place.location?.longitude === "number" ? place.location.longitude : null,
      addressSource: "google_places",
      addressSelectionStatus: "selected",
    });
  } catch (error) {
    console.error("Google Place details proxy error:", error);
    return NextResponse.json({ error: "We could not retrieve the selected address. Please try again." }, { status: 500 });
  }
}
