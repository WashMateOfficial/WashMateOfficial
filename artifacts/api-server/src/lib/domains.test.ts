import { describe, expect, it } from "vitest";
import { deploymentDomains, getPublicAppUrl } from "./domains";

describe("getPublicAppUrl", () => {
  it("prefers the explicitly configured WashMate URL", () => {
    expect(getPublicAppUrl({
      WASHMATE_APP_URL: "https://washloop.net/",
      VERCEL_URL: "washmate-preview.vercel.app",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBe("https://washloop.net");
  });

  it("uses Render's public URL when no custom URL is set", () => {
    expect(getPublicAppUrl({
      RENDER_EXTERNAL_URL: "https://washmate-api.onrender.com",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBe("https://washmate-api.onrender.com");
  });

  it("uses Render's external hostname when only the hostname is available", () => {
    expect(getPublicAppUrl({
      RENDER_EXTERNAL_HOSTNAME: "washmate-api.onrender.com",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBe("https://washmate-api.onrender.com");
  });

  it("uses Vercel's production URL when no custom URL is set", () => {
    expect(getPublicAppUrl({
      VERCEL_PROJECT_PRODUCTION_URL: "washmate.vercel.app",
      VERCEL_URL: "washmate-git-branch.vercel.app",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBe("https://washmate.vercel.app");
  });

  it("falls back to the Vercel deployment URL for previews", () => {
    expect(getPublicAppUrl({
      VERCEL_URL: "washmate-preview.vercel.app",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBe("https://washmate-preview.vercel.app");
  });

  it("allows localhost over HTTP only outside production", () => {
    expect(getPublicAppUrl({
      WASHMATE_APP_URL: "http://localhost:4173/",
      NODE_ENV: "development",
    } as NodeJS.ProcessEnv)).toBe("http://localhost:4173");
    expect(getPublicAppUrl({
      WASHMATE_APP_URL: "http://localhost:4173/",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBeUndefined();
  });

  it("ignores malformed URL settings and fails closed when no URL is usable", () => {
    expect(getPublicAppUrl({
      WASHMATE_APP_URL: "not a valid url",
      NEXT_PUBLIC_SITE_URL: "http://example.com",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toBeUndefined();
  });
});

describe("deploymentDomains", () => {
  it("includes Render's injected hostname in the production allowlist", () => {
    expect(deploymentDomains({
      RENDER_EXTERNAL_HOSTNAME: "washmate-api.onrender.com",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv)).toContain("washmate-api.onrender.com");
  });
});
