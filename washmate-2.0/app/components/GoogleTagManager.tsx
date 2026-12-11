"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

const containerId = "GTM-M3JN9LDF";

declare global {
  interface Window {
    dataLayer: Array<Record<string, unknown>>;
  }
}

export default function GoogleTagManager() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    // Exclude query strings because booking URLs may contain customer-entered data.
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: "washmate_page_view",
      page_path: pathname,
      page_location: window.location.origin + pathname,
    });
  }, [pathname]);

  return (
    <>
      <Script id="washmate-gtm-init" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
          window.dataLayer.push({'gtm.start': new Date().getTime(), event: 'gtm.js'});
          (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});
          var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!=='dataLayer'?'&l='+l:'';
          j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;
          f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${containerId}');`}
      </Script>
      <noscript>
        <iframe
          src={`https://www.googletagmanager.com/ns.html?id=${containerId}`}
          height="0"
          width="0"
          style={{ display: "none", visibility: "hidden" }}
          title="Google Tag Manager"
        />
      </noscript>
    </>
  );
}
