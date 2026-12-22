import { afterEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "./analytics";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trackEvent", () => {
  it("queues a non-identifying event for GTM when gtag is unavailable", () => {
    const dataLayer: unknown[] = [];
    vi.stubGlobal("window", { dataLayer });

    trackEvent("pickup_requested", { status: "pending" });

    expect(dataLayer).toEqual([{ event: "pickup_requested", status: "pending" }]);
  });

  it("sends events through the GA4 gtag API when available", () => {
    const gtag = vi.fn();
    vi.stubGlobal("window", { gtag, dataLayer: [] });

    trackEvent("order_claimed", { status: "accepted" });

    expect(gtag).toHaveBeenCalledWith("event", "order_claimed", { status: "accepted" });
  });

  it("does not throw when analytics is unavailable", () => {
    vi.stubGlobal("window", undefined);
    expect(() => trackEvent("pickup_requested")).not.toThrow();
  });
});
