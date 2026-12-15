import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://washmate-stripe-test.onrender.com").replace(/\/+$/, "");
  const lastModified = new Date();
  return [
    { url: siteUrl + "/", lastModified, changeFrequency: "weekly", priority: 1 },
    { url: siteUrl + "/jobs/washer", lastModified, changeFrequency: "weekly", priority: 0.9 },
  ];
}
