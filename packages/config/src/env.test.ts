import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

const REQUIRED = {
  CLERK_SECRET_KEY: "sk_test_x",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_x",
  CLERK_WEBHOOK_SECRET: "whsec_x",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/postgres",
  ANTHROPIC_API_KEY: "sk-ant-test",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_test",
  VOYAGE_API_KEY: "pa-test",
  AGENT_CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64),
  MFA_SECRET_ENCRYPTION_KEY: "b".repeat(64),
  MFA_STEP_UP_SECRET: "c".repeat(64),
};

describe("loadEnv", () => {
  it("defaults NODE_ENV to development and allows no Sentry DSN", () => {
    const result = loadEnv(REQUIRED);
    expect(result.NODE_ENV).toBe("development");
    expect(result.SENTRY_DSN).toBeUndefined();
  });

  it("accepts a valid Sentry DSN", () => {
    const result = loadEnv({
      ...REQUIRED,
      NODE_ENV: "development",
      SENTRY_DSN: "https://example.ingest.sentry.io/123",
    });
    expect(result.SENTRY_DSN).toBe("https://example.ingest.sentry.io/123");
  });

  it("rejects an invalid NODE_ENV value", () => {
    expect(() => loadEnv({ ...REQUIRED, NODE_ENV: "staging" })).toThrow(/Invalid environment variables/);
  });

  it("rejects a malformed Sentry DSN", () => {
    expect(() => loadEnv({ ...REQUIRED, SENTRY_DSN: "not-a-url" })).toThrow(/Invalid environment variables/);
  });

  it("requires SENTRY_DSN in production", () => {
    expect(() => loadEnv({ ...REQUIRED, NODE_ENV: "production" })).toThrow(/SENTRY_DSN is required/);
  });

  it("rejects a missing Clerk secret key", () => {
    const { CLERK_SECRET_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/CLERK_SECRET_KEY/);
  });

  it("rejects a missing DATABASE_URL", () => {
    const { DATABASE_URL: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it("rejects a missing ANTHROPIC_API_KEY", () => {
    const { ANTHROPIC_API_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/ANTHROPIC_API_KEY/);
  });

  it("allows AI_MODEL to be unset", () => {
    const result = loadEnv(REQUIRED);
    expect(result.AI_MODEL).toBeUndefined();
  });

  it("rejects a missing NEXT_PUBLIC_SUPABASE_URL", () => {
    const { NEXT_PUBLIC_SUPABASE_URL: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("rejects a missing SUPABASE_SECRET_KEY", () => {
    const { SUPABASE_SECRET_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it("rejects a missing VOYAGE_API_KEY", () => {
    const { VOYAGE_API_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/VOYAGE_API_KEY/);
  });

  it("allows NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to be unset", () => {
    const result = loadEnv(REQUIRED);
    expect(result.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).toBeUndefined();
  });

  it("rejects a missing AGENT_CREDENTIAL_ENCRYPTION_KEY", () => {
    const { AGENT_CREDENTIAL_ENCRYPTION_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/AGENT_CREDENTIAL_ENCRYPTION_KEY/);
  });

  it("rejects an AGENT_CREDENTIAL_ENCRYPTION_KEY that isn't 64 hex characters", () => {
    expect(() => loadEnv({ ...REQUIRED, AGENT_CREDENTIAL_ENCRYPTION_KEY: "too-short" })).toThrow(
      /AGENT_CREDENTIAL_ENCRYPTION_KEY/,
    );
  });

  it("rejects a missing MFA_SECRET_ENCRYPTION_KEY", () => {
    const { MFA_SECRET_ENCRYPTION_KEY: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/MFA_SECRET_ENCRYPTION_KEY/);
  });

  it("rejects an MFA_SECRET_ENCRYPTION_KEY that isn't 64 hex characters", () => {
    expect(() => loadEnv({ ...REQUIRED, MFA_SECRET_ENCRYPTION_KEY: "too-short" })).toThrow(
      /MFA_SECRET_ENCRYPTION_KEY/,
    );
  });

  it("rejects a missing MFA_STEP_UP_SECRET", () => {
    const { MFA_STEP_UP_SECRET: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrow(/MFA_STEP_UP_SECRET/);
  });

  it("allows Inngest keys to be unset in development", () => {
    const result = loadEnv(REQUIRED);
    expect(result.INNGEST_EVENT_KEY).toBeUndefined();
    expect(result.INNGEST_SIGNING_KEY).toBeUndefined();
  });

  it("requires INNGEST_EVENT_KEY in production", () => {
    expect(() =>
      loadEnv({ ...REQUIRED, NODE_ENV: "production", SENTRY_DSN: "https://example.ingest.sentry.io/123", INNGEST_SIGNING_KEY: "signkey" }),
    ).toThrow(/INNGEST_EVENT_KEY is required/);
  });

  it("requires INNGEST_SIGNING_KEY in production", () => {
    expect(() =>
      loadEnv({ ...REQUIRED, NODE_ENV: "production", SENTRY_DSN: "https://example.ingest.sentry.io/123", INNGEST_EVENT_KEY: "eventkey" }),
    ).toThrow(/INNGEST_SIGNING_KEY is required/);
  });
});
