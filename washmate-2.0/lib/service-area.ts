/**
 * WashMate launch service-area gate.
 *
 * Populate WASHMATE_SERVICE_AREA_ZIPS with comma-separated, residential
 * delivery ZIP codes approved for the Kansas City, MO-KS launch area.
 * Deliberately fails closed when the allowlist is missing or malformed.
 */
export type ServiceAreaCheck =
  | { ok: true }
  | { ok: false; reason: "configuration_missing" | "zip_not_covered" };

export function checkWashMateServiceArea(postalCode: unknown): ServiceAreaCheck {
  const zip = String(postalCode ?? "").trim();
  if (!/^\\d{5}$/.test(zip)) return { ok: false, reason: "zip_not_covered" };

  const raw = process.env.WASHMATE_SERVICE_AREA_ZIPS ?? "";
  const entries = raw.split(/[\\s,;]+/).filter(Boolean);
  const approved = new Set(entries.filter((entry) => /^\\d{5}$/.test(entry)));

  if (approved.size === 0 || approved.size !== entries.length) {
    return { ok: false, reason: "configuration_missing" };
  }

  return approved.has(zip) ? { ok: true } : { ok: false, reason: "zip_not_covered" };
}
