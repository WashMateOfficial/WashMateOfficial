const SQUARE_API_VERSION = "2026-11-18";

export function squareConfig() {
  const accessToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  const environment = process.env.SQUARE_ENVIRONMENT?.trim() || "sandbox";
  if (!accessToken || !locationId || !["sandbox", "production"].includes(environment)) {
    throw new Error("Square checkout is not configured.");
  }
  return {
    accessToken,
    locationId,
    baseUrl: environment === "production"
      ? "https://connect.squareup.com"
      : "https://connect.squareupsandbox.com",
    environment,
  };
}

export async function squareRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const config = squareConfig();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${config.accessToken}`);
  headers.set("Square-Version", SQUARE_API_VERSION);
  headers.set("Content-Type", "application/json");
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Square API request failed", response.status, data);
    throw new Error("Square could not process the checkout request.");
  }
  return data as T;
}
