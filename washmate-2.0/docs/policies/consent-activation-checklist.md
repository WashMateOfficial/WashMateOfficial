# WashMate policy-consent activation checklist

## Current state

The consent flow is implemented in code but deliberately **inactive by default**. The three linked policy pages are visibly marked as drafts. The generated policy documents still require legal review and publication; do not ask customers or Washers to accept draft legal language.

## Before activation

1. Have qualified counsel review the Terms of Service, Privacy Policy, and Refund & Cancellation Policy for Missouri, Kansas, and the actual WashMate operating model.
2. Replace the draft pages at `/policies/terms`, `/policies/privacy`, and `/policies/refunds` with the complete approved documents.
3. Update `CURRENT_POLICY_VERSIONS` in `lib/policy-consent.ts` to the approved, immutable version identifiers.
4. Apply migration `20261229110000_washmate_policy_consent_audit.sql` to the intended Supabase environment after review. This migration has **not** been applied by this code change.
5. Confirm the policy-consent table is accessible only to trusted server-side service-role code; do not add client grants or public RLS policies. The migration also revokes direct client writes to the legacy `provider_applications` table so the application route cannot be bypassed.
6. Set both deployment environment variables to the exact string `true`:
   - `WASHMATE_POLICY_DOCUMENTS_PUBLISHED=true`
   - `WASHMATE_POLICY_CONSENT_ENABLED=true`
7. Test that order creation and Washer application submission return HTTP 428 with code `policy_consent_required` when the current versions have not been accepted.
8. Test that a checked agreement creates an audit record with user ID, all three document versions, acceptance context, acceptance statement, and timestamp.
9. Change one policy version in a test environment and confirm users must accept the new version again.
10. Test the web and mobile booking flows and the web Washer application flow before considering release.

## Safety boundaries

- This branch change does not apply a database migration, change deployment environment variables, merge a branch, or deploy the application.
- Consent is recorded when a signed-in user submits an order or Washer application after affirmatively checking the agreement, not merely when the form is opened.
- A previous acceptance of the same three versions applies to both customer-order and Washer-application submissions.
- The consent record intentionally excludes IP address and device fingerprint data.
