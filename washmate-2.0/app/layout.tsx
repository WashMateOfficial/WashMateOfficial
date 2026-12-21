import type { Metadata } from "next";
import "./globals.css";
import AnalyticsIdentity from "./components/AnalyticsIdentity";
import GoogleAnalytics from "./components/GoogleAnalytics";
import GoogleTagManager from "./components/GoogleTagManager";

export const metadata: Metadata = {
  title: "WashMate | Laundry day, made lighter",
  description: "Book dependable laundry pickup and delivery with WashMate.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><AnalyticsIdentity /><GoogleAnalytics /><GoogleTagManager />{children}</body>
    </html>
  );
}
