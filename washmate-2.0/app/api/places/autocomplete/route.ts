import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GOOGLE_AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";

export async function POST(request: Request) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Address suggestions are not configured yet." }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => null);
    const input = typeof body?.input === "string" ? body.input.trim().slice(0, 200) : "";
    const sessionToken = typeof body?.sessionToken === "string" ? body.sessionToken.slice(0, 128) : "";
    if (input.length < 3 || !sessionToken) {
      return NextResponse.json({ suggestions: [] });
    }

    const googleResponse = await fetch(GOOGLE_AUTOCOMPLETE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",
      },
      body: JSON.stringify({
        input,
        sessionToken,
        includedRegionCodes: ["us"],
        languageCode: "en",
        locationBias: {
          circle: {
            center: { latitude: 39.0997, longitude: -94.5786 },
            radius: 50000,
          },
        },
      }),
      cache: "no-store",
    });

    if (!googleResponse.ok) {
      const detail = await googleResponse.text();
      console.error("Google Places autocomplete request failed:", googleResponse.status, detail.slice(0, 400));
      return NextResponse.json({ error: "Address suggestions are temporarily unavailable." }, { status: 502 });
    }

    const result = await googleResponse.json();
    const suggestions = Array.isArray(result.suggestions)
      ? result.suggestions.flatMap((item: { placePrediction?: { placeId?: string; text?: { text?: string } } }) => {
          const prediction = item.placePrediction;
          return prediction?.placeId && prediction.text?.text
            ? [{ placeId: prediction.placeId, description: prediction.text.text }]
            : [];
        }).slice(0, 5)
      : [];

    return NextResponse.json({ suggestions });
  } catch (error) {
    console.error("Google Places autocomplete proxy error:", error);
    return NextResponse.json({ error: "Address suggestions are temporarily unavailable." }, { status: 500 });
  }
}
