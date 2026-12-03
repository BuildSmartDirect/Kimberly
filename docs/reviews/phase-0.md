# Phase 0 security review — Foundation

Scope: Turborepo/pnpm monorepo scaffold, `apps/kimberly` Next.js shell, CI, Sentry wiring. No auth, no database, no agent connections exist yet — most of CLAUDE.md's security rules don't yet apply because there's no data or business logic to protect. This review checks only what Phase 0 actually touches.

## Findings

- **No secrets in the repo.** `.env.example` lists every variable with no real values. `.gitignore` excludes `.env`, `.env.*` (with `!.env.example` carved back in), plus build output (`.next/`, `dist/`, `coverage/`, `playwright-report/`, `test-results/`, `.turbo/`). Confirmed via `git status` that nothing containing real credentials is tracked.
- **Env validation fails fast.** `packages/config/src/env.ts` validates `process.env` with Zod at import time and throws with a clear message on invalid/missing values; it additionally requires `SENTRY_DSN` when `NODE_ENV=production`, so a prod deploy without error monitoring configured won't start. Covered by 5 unit tests (`env.test.ts`).
- **Sentry DSNs are split correctly.** `NEXT_PUBLIC_SENTRY_DSN` (client, intentionally public) vs `SENTRY_DSN` (server/edge, not exposed to the browser bundle) — kept as separate env vars so a server-only value can never leak into client JS.
- **No authentication, authorization, tenant isolation, audit logging, or agent connections exist in this phase** — nothing to check yet. These are the subjects of Phase 1 (admin shell / RLS / audit log) and Phase 4 (agent SDK), and must be reviewed again when built.
- **Dependencies:** all added packages are mainstream, actively maintained (Next.js, React, Tailwind, Sentry, Vitest, Playwright, Turborepo, Zod, ESLint). Two packages required explicit build-script approval during `pnpm install` (`esbuild`, `@sentry/cli`) — both are well-known tools whose postinstall scripts just fetch their own native binaries; approved via `pnpm approve-builds` and recorded in `pnpm-workspace.yaml`'s `allowBuilds`. Dependabot (npm + GitHub Actions ecosystems) and CodeQL are both configured to run going forward.
- **CI runs on every PR and on push to `main`:** install, typecheck, lint, unit tests, e2e tests — so a broken build can't merge silently. No secrets are referenced in the workflow beyond Sentry org/project/token placeholders that are optional (sourcemap upload is skipped without `SENTRY_AUTH_TOKEN`).
- **The health route (`/api/health`) leaks no sensitive data** — only `{status, version, timestamp}`, no internal paths, stack traces, or env values.

## Nothing flagged as a vulnerability

No code in this phase handles user input, authentication, money, or customer data, so there is no attack surface yet beyond "don't ship secrets" and "don't let the build silently break," both of which are covered above.

## Carried forward to later phases

- Phase 1 must add: Clerk auth + MFA enforcement, `requireRole()` deny-by-default checks, RLS + `tenant_id` on every table, append-only audit log.
- Phase 4 must add: OAuth 2.1 client-credentials for agent tool calls, HMAC-signed events with replay rejection, approval-tier enforcement.
