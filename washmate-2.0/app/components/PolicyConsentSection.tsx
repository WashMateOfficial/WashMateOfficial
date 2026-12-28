"use client";

import Link from "next/link";

type Props = {
  enabled: boolean;
  ready: boolean;
  accepted: boolean;
  alreadyAccepted: boolean;
  onChange: (checked: boolean) => void;
};

export function PolicyConsentSection({ enabled, ready, accepted, alreadyAccepted, onChange }: Props) {
  if (!enabled) return null;
  return (
    <section className="form-section" aria-labelledby="washmate-policy-consent-title">
      <div className="form-section-heading">
        <span>✳</span>
        <div>
          <h2 id="washmate-policy-consent-title">WashMate policies</h2>
          <p>Review the policies before submitting your order or Washer application.</p>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, margin: "8px 0 16px" }}>
        <Link href="/policies/terms" target="_blank" rel="noreferrer">Terms of Service ↗</Link>
        <Link href="/policies/privacy" target="_blank" rel="noreferrer">Privacy Policy ↗</Link>
        <Link href="/policies/refunds" target="_blank" rel="noreferrer">Refund & Cancellation Policy ↗</Link>
      </div>
      {!ready ? (
        <p role="status" style={{ color: "#8b5b16", fontSize: 13 }}>
          We could not verify your current policy status. Refresh this page before submitting.
        </p>
      ) : alreadyAccepted ? (
        <p role="status" style={{ color: "#315a42", fontSize: 13 }}>
          Your account has already accepted the current versions of these policies.
        </p>
      ) : (
        <label className="washer-consent">
          <input type="checkbox" checked={accepted} onChange={(event) => onChange(event.target.checked)} required />
          <span>
            <strong>Required policy agreement *</strong>
            <small>I have reviewed and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy.</small>
          </span>
        </label>
      )}
    </section>
  );
}
