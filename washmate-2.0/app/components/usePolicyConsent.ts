"use client";

import { useCallback, useEffect, useState } from "react";

type PolicyConsentState = {
  enabled: boolean;
  accepted: boolean;
  alreadyAccepted: boolean;
  ready: boolean;
};

export function usePolicyConsent() {
  const [state, setState] = useState<PolicyConsentState>({
    enabled: false, accepted: false, alreadyAccepted: false, ready: false,
  });

  useEffect(() => {
    let active = true;
    fetch("/api/policy-consent", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) return { enabled: false, accepted: false };
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to check policy acceptance.");
        return data;
      })
      .then((data) => {
        if (!active) return;
        const accepted = data.accepted === true;
        setState({ enabled: data.enabled === true, accepted, alreadyAccepted: accepted, ready: true });
      })
      .catch(() => {
        if (active) setState({ enabled: true, accepted: false, alreadyAccepted: false, ready: false });
      });
    return () => { active = false; };
  }, []);

  const setChecked = useCallback((checked: boolean) => {
    setState((current) => ({ ...current, accepted: current.alreadyAccepted || checked }));
  }, []);

  return { ...state, setChecked };
}
