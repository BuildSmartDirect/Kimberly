import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Sentry (optional in development; required in production so errors are captured)
  SENTRY_DSN: z.string().url().optional(),
  NEXT_PUBLIC_SENTRY_DSN: z.string().url().optional(),

  // Phase 1 — Clerk auth
  CLERK_SECRET_KEY: z.string().min(1),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().min(1),
  CLERK_WEBHOOK_SECRET: z.string().min(1),

  // Phase 1 — Postgres (pooled connection; DIRECT_URL is only used by packages/db's
  // migration/seed scripts, never by the running app, so it's not validated here)
  DATABASE_URL: z.string().min(1),

  // Phase 1 — Supabase API keys. NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY stays optional —
  // nothing client-side talks to Supabase directly yet. The other two are required as
  // of Phase 3's Storage-backed document uploads (server-side only).
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().min(1),

  // Phase 2 — Anthropic (Vercel AI SDK)
  ANTHROPIC_API_KEY: z.string().min(1),
  // Ops-level fallback default model. See apps/kimberly/src/brain/models.ts
  // for the full DB (owner_profile.selectedModel) > env > hardcoded-default
  // precedence — this is optional because the hardcoded default always wins
  // if neither is set.
  AI_MODEL: z.string().optional(),

  // Phase 3 — Voyage AI embeddings (memories + document chunks)
  VOYAGE_API_KEY: z.string().min(1),

  // Phase 4 — agent registry. AGENT_CREDENTIAL_ENCRYPTION_KEY encrypts each
  // agent's shared secret at rest (AES-256-GCM); it must be exactly 32 raw
  // bytes, hex-encoded (64 hex characters). Inngest's own keys are optional
  // in development (its local dev server works without them) but required
  // in production, same pattern as SENTRY_DSN below.
  AGENT_CREDENTIAL_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, "must be 64 hex characters (32 bytes)"),
  INNGEST_EVENT_KEY: z.string().min(1).optional(),
  INNGEST_SIGNING_KEY: z.string().min(1).optional(),

  // Kimberly-native MFA (Google Authenticator/TOTP second factor for
  // owner/admin — see packages/auth/src/totp.ts). Two independent keys, not
  // reused from AGENT_CREDENTIAL_ENCRYPTION_KEY or each other, so
  // compromising one secret class doesn't unlock another.
  // MFA_SECRET_ENCRYPTION_KEY: AES-256-GCM key (32 raw bytes, hex-encoded)
  // for the stored TOTP secret. MFA_STEP_UP_SECRET: HMAC-SHA256 key (32 raw
  // bytes, hex-encoded) for the step-up cookie that records "this Clerk
  // session already completed a TOTP check."
  MFA_SECRET_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, "must be 64 hex characters (32 bytes)"),
  MFA_STEP_UP_SECRET: z.string().regex(/^[0-9a-f]{64}$/i, "must be 64 hex characters (32 bytes)"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${issues}`);
  }

  if (parsed.data.NODE_ENV === "production" && !parsed.data.SENTRY_DSN) {
    throw new Error("SENTRY_DSN is required when NODE_ENV=production");
  }

  if (parsed.data.NODE_ENV === "production" && !parsed.data.INNGEST_EVENT_KEY) {
    throw new Error("INNGEST_EVENT_KEY is required when NODE_ENV=production");
  }

  if (parsed.data.NODE_ENV === "production" && !parsed.data.INNGEST_SIGNING_KEY) {
    throw new Error("INNGEST_SIGNING_KEY is required when NODE_ENV=production");
  }

  return parsed.data;
}
