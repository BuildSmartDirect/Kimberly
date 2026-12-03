import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

describe("loadEnv", () => {
  it("defaults NODE_ENV to development and allows no Sentry DSN", () => {
    const result = loadEnv({});
    expect(result.NODE_ENV).toBe("development");
    expect(result.SENTRY_DSN).toBeUndefined();
  });

  it("accepts a valid Sentry DSN", () => {
    const result = loadEnv({
      NODE_ENV: "development",
      SENTRY_DSN: "https://example.ingest.sentry.io/123",
    });
    expect(result.SENTRY_DSN).toBe("https://example.ingest.sentry.io/123");
  });

  it("rejects an invalid NODE_ENV value", () => {
    expect(() => loadEnv({ NODE_ENV: "staging" })).toThrow(/Invalid environment variables/);
  });

  it("rejects a malformed Sentry DSN", () => {
    expect(() => loadEnv({ SENTRY_DSN: "not-a-url" })).toThrow(/Invalid environment variables/);
  });

  it("requires SENTRY_DSN in production", () => {
    expect(() => loadEnv({ NODE_ENV: "production" })).toThrow(/SENTRY_DSN is required/);
  });
});
