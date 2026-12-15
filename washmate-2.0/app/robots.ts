import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://washmate-stripe-test.onrender.com").replace(/\/+$/, "");
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/jobs/washer"],
      disallow: ["/admin/", "/account/", "/washer/", "/api/"],
    },
    sitemap: siteUrl + "/sitemap.xml",
  };
}
