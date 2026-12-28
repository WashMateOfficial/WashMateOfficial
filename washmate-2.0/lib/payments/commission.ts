/**
 * WashMate's legacy laundry-subtotal revenue split calculation.
 *
 * The commission applies only to the laundry-service subtotal. Distance fees,
 * taxes, and tips are intentionally outside this calculation.
 *
 * Keep all values in integer cents. The washer receives the exact remainder,
 * ensuring the two service allocations always reconcile to the subtotal.
 */

export type CommissionSplit = {
  serviceSubtotalCents: number;
  commissionRateBps: number;
  washMateCommissionCents: number;
  washerShareCents: number;
};

export const DEFAULT_COMMISSION_RATE_BPS = 2_000; // 20% WashMate gross share; washer receives 80%

/**
 * Calculates the service-subtotal split using basis points (100 bps = 1%).
 * The administrator-configured rate is validated server-side before use.
 */
export function calculateCommissionSplit(
  serviceSubtotalCents: number,
  commissionRateBps: number = DEFAULT_COMMISSION_RATE_BPS,
): CommissionSplit {
  if (!Number.isSafeInteger(serviceSubtotalCents) || serviceSubtotalCents < 0) {
    throw new RangeError("Service subtotal must be a non-negative safe integer in cents.");
  }

  // Square limits an application fee to no more than 90% of the payment.
  // WashMate's admin setting is constrained to 0–90% as a defensive ceiling.
  if (!Number.isSafeInteger(commissionRateBps) || commissionRateBps < 0 || commissionRateBps > 9_000) {
    throw new RangeError("Commission rate must be an integer from 0 to 9000 basis points.");
  }

  const washMateCommissionCents = Math.round(
    (serviceSubtotalCents * commissionRateBps) / 10_000,
  );

  return {
    serviceSubtotalCents,
    commissionRateBps,
    washMateCommissionCents,
    washerShareCents: serviceSubtotalCents - washMateCommissionCents,
  };
}
