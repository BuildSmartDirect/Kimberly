import "server-only";

import { z } from "zod";

// packages/config's env.ts hardcodes Kimberly's own env vars, so it isn't
// reusable here — Jaden gets its own schema, same fail-fast pattern.
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Jaden's own Supabase project — never Kimberly's. DIRECT_URL is only used
  // by db:generate/db:migrate/db:seed, never by the running app.
  JADEN_DATABASE_URL: z.string().min(1),

  // Issued once by Kimberly at registration (Agents → Register agent). Used
  // both to verify Kimberly's inbound bearer tokens and to sign Jaden's
  // outbound events — one shared secret, matching Part B's design.
  KIMBERLY_SHARED_SECRET: z.string().min(1),
  // Kimberly's POST /api/events.
  KIMBERLY_EVENTS_URL: z.string().url(),
  // The UUID of Kimberly's tenants row for "build-smart-direct" — Jaden can't
  // look this up itself (no cross-database access), so the owner pastes it in.
  JADEN_TENANT_ID: z.string().uuid(),

  // No dedicated Sentry project exists for Jaden yet (not part of Phase 4c's
  // approved infrastructure list) — unlike Kimberly's env.ts, this stays
  // optional in every environment. sentry.*.config.ts's own `enabled: Boolean(...)`
  // guard means an unset DSN just disables reporting rather than breaking anything.
  SENTRY_DSN: z.string().url().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Invalid environment variables:\n${issues}`);
  }

  return parsed.data;
}

export const env = loadEnv(process.env);
