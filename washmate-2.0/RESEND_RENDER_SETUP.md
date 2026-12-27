# WashMate Resend + Render Setup

This guide configures WashMate's server-side email delivery. The application uses the official Resend Node.js SDK from the `resend` package. The API key must remain in Render's private environment variables and must never be committed to GitHub or placed in a `NEXT_PUBLIC_*` variable.

## Current WashMate choices

- Primary sending domain: `laundrylinkup.app`
- Suggested sender: `WashMate <orders@laundrylinkup.app>`
- Secondary domain: `washloop.net` (not used for WashMate transactional email at this stage)
- Render preview service: [washmate-2-0-preview-tpt9](https://dashboard.render.com/web/srv-dcdjuiek1f9s738saku0)
- GitHub repository: `WashMateOfficial/WashMateOfficial`
- Current implementation branch: `feature/washmate-pricing-279-per-bag-27`

**Important transfer hold:** The domains are still being transferred from Replit to Name.com. Do not edit DNS or attempt Resend domain verification until Name.com confirms that `laundrylinkup.app` is active in the Name.com account and its DNS zone is manageable there.

## Part A — Verify the domain in Resend

1. Sign in to [Resend](https://resend.com/).
2. Open [Domains](https://resend.com/domains).
3. Choose **Add Domain**.
4. Enter `laundrylinkup.app`.
5. Select the region Resend recommends for the account, then add the domain.
6. Keep the Resend DNS-record screen open. It will show the exact record type, host/name, value, and any priority/TTL details needed.
7. After the transfer is complete, sign in to [Name.com](https://www.name.com/).
8. Open the domain management page for `laundrylinkup.app`, then open its DNS records / DNS management.
9. Add each DNS record exactly as Resend displays it. Copy the record type, host/name, value, and priority where shown. Name.com may automatically append the domain to a host field; follow Name.com's field format and avoid duplicating the domain suffix.
10. Do not delete or replace unrelated existing DNS records. If Resend identifies an existing SPF record, update/merge it as instructed rather than publishing multiple SPF TXT records for the same hostname.
11. Return to Resend and select **Verify** / **I've added the records**. DNS propagation can take time; keep checking until Resend reports the domain as verified.

Only add the records Resend actually gives you. Do not copy DNS values from an example or guess them. MX records are only needed if you separately choose to receive mail through Resend; sending verification records are the ones shown for your sending setup.

## Part B — Create a Resend API key

1. In Resend, open [API Keys](https://resend.com/api-keys).
2. Choose **Create API Key**.
3. Name it something clear, such as `WashMate Render Preview`.
4. Choose the narrowest permission that supports sending email (sending access only, if available).
5. If Resend offers domain restriction, restrict this key to `laundrylinkup.app`.
6. Create the key and copy it once into a secure password manager temporarily.
7. Never paste the key into ChatGPT, GitHub, source code, a screenshot, a public issue, or a `NEXT_PUBLIC_*` setting.

Use a separate key for production later rather than reusing the preview key.

## Part C — Add the values in Render

Do this only after the Resend SDK code is deployed to the intended Render service and the domain is verified. The current Render preview service has historically been connected to the foundation branch, while this integration is being prepared on the feature branch. Confirm that the service is running a build containing the Resend SDK changes before adding the sending key; otherwise an older build may not use the SDK implementation.

1. Open the [WashMate Render preview service](https://dashboard.render.com/web/srv-dcdjuiek1f9s738saku0).
2. Confirm the service name and branch. Do not change the production service or production credentials as part of preview setup.
3. In the left menu, select **Environment**.
4. Under **Environment Variables**, select **Edit** or **Add Environment Variable**.
5. Add the following variables one at a time:

| Key | Value to enter | Notes |
|---|---|---|
| `RESEND_API_KEY` | Paste the secret API key created in Part B | Secret; server-only. Do not prefix with `NEXT_PUBLIC_`. |
| `WASHMATE_FROM_EMAIL` | `WashMate <orders@laundrylinkup.app>` | Use only after Resend verifies `laundrylinkup.app`. |
| `NEXT_PUBLIC_SITE_URL` | The exact public origin of this Render app, e.g. `https://your-service.onrender.com` | Use the actual URL shown in Render; no trailing slash. Used to build dispatch and checkout links. |
| `DISPATCH_WORKER_SECRET` | A newly generated long random secret | Separate from the Resend API key. This protects the internal dispatch endpoint. |

6. For `DISPATCH_WORKER_SECRET`, generate a random value in a trusted terminal, for example with `openssl rand -hex 32`. Copy the generated value directly into Render and your GitHub Actions secret. Do not send it in chat or commit it.
7. Do not add `RESEND_API_KEY` to the GitHub repository, a GitHub Actions variable, or the frontend. Only the worker's URL and the separate dispatch secret are used by GitHub Actions.
8. Save using **Save, rebuild, and deploy** once the feature branch code is actually configured on this preview service. Render documents that this option rebuilds and deploys with the new environment values. Do not do this on production without a separate approval.
9. Open the deployment logs and confirm the build succeeds. The application should not print the API key.

If the Render service is configured with a different root directory or environment than expected, stop and confirm the service configuration before adding values. The Next.js app is in `washmate-2.0`.

## Part D — Configure the GitHub Actions dispatch trigger

The current workflow at `.github/workflows/washmate-dispatch-fanout.yml` is manual-only. It calls the internal dispatch endpoint; it does not run on a timer yet.

1. In GitHub, open the `WashMateOfficial/WashMateOfficial` repository.
2. Open **Settings → Secrets and variables → Actions**.
3. Under **Variables**, add:
   - Name: `DISPATCH_WORKER_URL`
   - Value: the Render app's full base URL, such as `https://your-service.onrender.com` (use the exact URL shown by Render; no trailing slash and no path).
4. Under **Secrets**, add:
   - Name: `DISPATCH_WORKER_SECRET`
   - Value: the exact same random value entered in Render for `DISPATCH_WORKER_SECRET`.
5. Do not create a GitHub secret for `RESEND_API_KEY`; the Resend SDK is called inside the Render server.
6. Open **Actions → WashMate dispatch notification outbox → Run workflow** to manually trigger delivery after a test order has been created and the washer broadcast outbox contains pending records.

The dispatch worker also attempts push delivery where a washer has an enabled push token. This guide configures email only; it does not configure mobile push.

## Part E — Test safely

1. Start with a non-production preview service and a test order. Do not use a real customer's personal email address for provider-event simulations.
2. For Resend event simulation, use the official test recipient addresses:
   - `delivered@resend.dev`
   - `bounced@resend.dev`
   - `complained@resend.dev`
   - `suppressed@resend.dev`
3. The normal WashMate workflow sends washer broadcast messages to the washer email stored for the eligible washer, and sends the secure Square checkout link to the customer only after a washer successfully claims the order.
4. Check the Resend email logs for the message status and message ID. Check Render logs for application/network failures and the database outbox status for sent/failed attempts.
5. Confirm the washer broadcast email contains only a ZIP/area and order summary—not the customer's full pickup address.
6. Confirm the customer checkout email contains the secure checkout link and that the checkout token expires as designed.
7. Do not turn on live Square checkout as part of email testing. Tax configuration and separate payment acceptance tests remain independent launch requirements.

## What each setting belongs to

- **Resend:** sending domain verification and the API key.
- **Name.com:** DNS records supplied by Resend, but only after the domain transfer finishes.
- **Render:** `RESEND_API_KEY`, `WASHMATE_FROM_EMAIL`, `NEXT_PUBLIC_SITE_URL`, and the private `DISPATCH_WORKER_SECRET`.
- **GitHub Actions:** `DISPATCH_WORKER_URL` as a variable and the matching `DISPATCH_WORKER_SECRET` as a secret.
- **GitHub source code:** SDK dependency and server-side send logic only. Never store actual credentials here.

## Official references

- [Resend Domains](https://resend.com/domains)
- [Resend API Keys](https://resend.com/api-keys)
- [Resend Node.js SDK](https://resend.com/nodejs/)
- [Resend email idempotency](https://resend.com/features/email-api)
- [Render environment variables and secrets](https://render.com/docs/configure-environment-variables)
