"use client";

import { useEffect, useRef, useState } from "react";
import { loadConnectAndInitialize } from "@stripe/connect-js";

export default function StripeOnboarding() {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let elements: HTMLElement[] = [];
    async function mount() {
      try {
        const initial = await fetch("/api/washer/stripe/account-session", { method: "POST", cache: "no-store" });
        const initialData = await initial.json();
        if (!initial.ok) throw new Error(initialData.error || "Stripe onboarding is unavailable.");
        const connect = loadConnectAndInitialize({
          publishableKey: initialData.publishableKey,
          let firstSecret = initialData.clientSecret as string;
        fetchClientSecret: async () => {
            if (firstSecret) {
              const secret = firstSecret;
              firstSecret = "";
              return secret;
            }
            const response = await fetch("/api/washer/stripe/account-session", { method: "POST", cache: "no-store" });
            const data = await response.json();
            if (!response.ok || typeof data.clientSecret !== "string") throw new Error(data.error || "Could not refresh Stripe onboarding.");
            return data.clientSecret;
          },
        });
        const banner = connect.create("notification-banner");
        const onboarding = connect.create("account-onboarding");
        elements = [banner, onboarding];
        if (active && host.current) {
          host.current.replaceChildren(banner, onboarding);
          setLoading(false);
        }
      } catch (caught) {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Stripe onboarding could not be loaded.");
          setLoading(false);
        }
      }
    }
    void mount();
    return () => {
      active = false;
      if (host.current) host.current.replaceChildren();
      elements = [];
    };
  }, []);

  return (
    <section>
      {loading ? <p role="status">Preparing secure Stripe onboarding…</p> : null}
      {error ? <p role="alert" style={{ color: "#a33b31" }}>{error}</p> : null}
      <div ref={host} />
    </section>
  );
}
