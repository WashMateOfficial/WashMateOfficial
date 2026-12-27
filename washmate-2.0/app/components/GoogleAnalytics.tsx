"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

declare global {
  interface Window {
    gtagDataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || "G-394180G9TR";

export default function GoogleAnalytics() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    window.gtagDataLayer = window.gtagDataLayer || [];
    window.gtag = window.gtag || function (...args: unknown[]) { window.gtagDataLayer?.push(args); };
    window.gtag("event", "page_view", {
      page_path: pathname,
      page_location: window.location.origin + pathname,
      page_title: document.title,
    });
  }, [pathname]);

  return (
    <>
      <Script
        id="washmate-google-tag"
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}&l=gtagDataLayer`}
        strategy="afterInteractive"
      />
      <Script id="washmate-google-tag-init" strategy="afterInteractive">
        {`window.gtagDataLayer = window.gtagDataLayer || [];
          window.gtag = window.gtag || function(){window.gtagDataLayer.push(arguments);};
          window.gtag("js", new Date());
          window.gtag("config", "${measurementId}", { send_page_view: false });`}
      </Script>
    </>
  );
}
