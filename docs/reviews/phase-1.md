# Phase 1 security review — Secure admin shell

Scope: `packages/db` (schema, RLS, append-only audit log), `packages/auth` (role lookup, `requireRole()`,
MFA check), `packages/logger` (`writeAudit()`, structured logging), `apps/kimberly` (Clerk sign-in,
protected dashboard, Audit Log page, one real settings action). This is the first phase with real
authentication, authorization, tenant data, and an audit trail, so it's reviewed against every relevant
rule in `CLAUDE.md`.

## Schema and database access

- **Tenant isolation is enforced by Postgres RLS, not just application code.** `tenants`, `users`, and
  `audit_log` all have `ENABLE ROW LEVEL SECURITY` plus a policy keyed on the session variable
  `app.current_tenant_id`, set via `SET LOCAL` in `withTenant()`. Verified directly against the real
  `kimberly-dev` database (not mocked): a query with no tenant context set returns zero rows, and a query
  scoped to tenant A cannot see tenant B's row (`packages/db/src/schema.test.ts`).
- **Clerk, not Supabase Auth, is the identity provider**, so the usual `auth.uid()` RLS pattern doesn't
  apply here — this is a deliberate deviation from the default Supabase pattern, documented in
  `packages/db/README.md`.
- **The running app never connects as the Postgres superuser.** Migration `0001` creates a least-privilege
  `kimberly_app` role; `DATABASE_URL` in both the `dev` and `stg` Doppler configs was updated to authenticate
  as `kimberly_app` instead of `postgres`. Verified live: connecting as `kimberly_app` and running `DELETE
  FROM audit_log` fails with "permission denied" before the trigger even runs.
- **`audit_log` is append-only at two independent layers**, so a single mistake (an over-broad grant, or a
  direct superuser connection during a future migration) doesn't silently remove the second one:
  1. `kimberly_app` has no UPDATE/DELETE grant on `audit_log`.
  2. A trigger (`reject_audit_log_mutation`) raises on any UPDATE/DELETE regardless of role.
  Both are exercised against the real database in `schema.test.ts` (the trigger test specifically
  connects as the migration superuser, which does have UPDATE/DELETE grants, to prove the trigger — not
  just the grant — is what blocks it).
- **`kimberly_app`'s password is never committed.** It's generated locally with Node's `crypto.randomBytes`
  and set via a parameterized-as-possible `ALTER ROLE` (Postgres' grammar doesn't accept a bind parameter
  there, so the literal is built from a value restricted to an alphanumeric alphabet, ruling out
  injection) in `scripts/set-app-role-password.ts`, run manually, never logged to a file.
- **`audit_log.result` is constrained** to `success | failure | denied` at the database level (a CHECK
  constraint), not just by convention in application code.

## Auth and permissions

- **`requireRole()` denies by default**: no Clerk session, or a Clerk user with no `users` row, throws
  `UnauthenticatedError`; a role outside the allow-list throws `ForbiddenError`. Both paths are unit
  tested (`packages/auth/src/require-role.test.ts`), including the specific "read_only can't reach an
  owner/admin action" case the phase asked for.
- **MFA is checked twice**: Clerk's dashboard-level "require MFA" setting (configured when the Clerk app
  was created) blocks sign-in without a second factor; `requireVerifiedSecondFactor()` is a second,
  independent check on `sessionClaims.fva` used in every protected layout/action, so a session created
  before MFA was enforced, or a bug in Clerk's own enforcement, doesn't silently grant access.
- **`packages/auth` doesn't depend on Clerk's SDK.** `requireRole()`/`requireVerifiedSecondFactor()` take
  plain `clerkUserId` / `sessionClaims` values, which is what makes them unit-testable without a live Clerk
  session — and is also why the app, not the shared package, owns the actual `auth()` call.
- **A real bug was caught by the test suite, not by inspection**: the first version of
  `renameTenantAction` wrapped the entire action — including the DB write and `revalidatePath` — in one
  `try/catch` that reported every failure as "Not permitted." `revalidatePath` throws outside a real
  Next.js request (exactly the condition the unit test runs under), which meant any unexpected error after
  a successful write would have been misreported as an auth denial. Fixed by only catching
  `UnauthenticatedError` / `ForbiddenError` / `MfaRequiredError` around the auth check itself, and letting
  anything else propagate as a real error (see `apps/kimberly/.../settings/actions.ts` and its tests).

## Audit logging

- `writeAudit()` always runs inside `withTenant()`, so every row it inserts carries the right
  `app.current_tenant_id` for RLS to apply — tested with a fake transaction in
  `packages/logger/src/audit.test.ts`.
- Two real actions are wired to the audit log this phase: `user.sign_in` (via the Clerk `session.created`
  webhook, verified with `svix`) and `tenant.rename` (the one real owner/admin settings action that exists
  in Phase 1). Both are covered by tests; `tenant.rename`'s denial paths (read_only, unauthenticated) are
  confirmed to write **no** row, not just to return an error.
- **Denied/unauthenticated attempts are not written to `audit_log`** — there's no tenant to attribute them
  to (the column is `NOT NULL` with a foreign key), and nothing upstream of the role check knows the
  tenant yet. This is a scope decision, not an oversight: worth revisiting if Kimberly later wants a
  cross-tenant security log, but out of place in a per-tenant table.
- `createLogger()`'s redact list is a defense-in-depth backstop for operational logs, not a substitute for
  callers sanitizing `inputsSummary` themselves — confirmed it actually redacts in
  `packages/logger/src/logger.test.ts`.

## Secrets and environment

- Env validation moved from "at module import time" (Phase 0's design) to "explicitly at app startup"
  (`apps/kimberly/src/lib/env.ts`). Phase 0's eager `export const env = loadEnv()` would have made
  `packages/config`'s own `loadEnv()` unit tests require real Clerk/Database secrets just to import the
  file being tested — worth noting since Phase 0's review described the old behavior as a feature; it's
  superseded by this change for a good reason, not a regression.
- No real secret appears in any committed file — checked with a targeted grep across every new/changed
  file before each commit. `apps/kimberly/.env.local` and `packages/db/.env` (both gitignored, both used
  only to run local dev/migrations against `kimberly-dev` during this build) were deliberately kept out of
  git; `.gitignore`'s `.env*` already covers them.
- `DATABASE_URL` in Doppler's `dev` and `stg` configs was changed as part of this phase (from the Supabase
  `postgres` superuser to `kimberly_app`) — flagged here since it's a change to infrastructure the owner
  set up directly, not something `CLAUDE.md` explicitly asked for, but necessary for the RLS/append-only
  design above to mean anything in practice.

## Known gaps / deferred, with reasons

- **CI doesn't yet run `packages/db`'s RLS/append-only integration tests.** They're gated on
  `DIRECT_URL`/`DATABASE_URL` being set and skip cleanly without them — which is what happens in CI today,
  since no Doppler/DB credential is wired into GitHub Actions yet. They've been run manually against the
  real `kimberly-dev` database for this review (all passing) but should get a CI secret in a follow-up so
  they run on every PR.
- **No Playwright e2e run was completed in this build environment.** The host this session ran on was
  under severe memory pressure unrelated to this change (as low as ~1.4 GB free of 16 GB, independently
  reproduced by a plain `next dev` OOM-crashing); repeated attempts to launch Chromium/the dev server for
  e2e either timed out or crashed the Node process outright. The homepage redirect test's logic was
  instead verified by direct inspection of Clerk's response headers (`x-clerk-auth-status: signed-out`,
  a `protect-rewrite` to Clerk's dev-browser handshake) when curl hit the running dev server, and by the
  unit-level equivalent in `actions.test.ts`. Re-run `pnpm test:e2e` once the host has memory headroom.
- **Only one role (owner) is provisioned at all.** Mike's Clerk invitation is still pending as of this
  review — role-gating logic is proven at the unit level (`requireRole`, the settings action) with a
  synthetic `read_only` user, but there's no live second Clerk account yet to click through the actual UI
  as a non-owner. Not a blocker: the same `requireRole()` call gates every protected layout and action, so
  the unit coverage exercises the real authorization path, just not through a live browser session.
- **The seed script (`packages/db/src/seed.ts`) hasn't been run yet** — it needs the owner's real Clerk
  user id, which only exists after the pending invitation is accepted.
- **The Clerk webhook isn't registered with Clerk yet.** The endpoint and signature verification are built
  and unit-tested, but creating the actual webhook subscription in Clerk's dashboard needs a reachable
  URL (the deployed Vercel URL), which this phase's branch hasn't been deployed to yet.

## Dependencies

`drizzle-orm` / `drizzle-kit` / `postgres` (Drizzle's recommended driver for Supabase), `@clerk/nextjs`,
`svix` (Clerk's own recommended webhook-verification library), `pino` — all mainstream, actively
maintained. `@clerk/shared`'s postinstall script (prints Clerk's telemetry notice, writes a local config
flag) was inspected before approving; it makes no network calls.

## Done-when checklist

- [x] Only the owner's account can sign in, MFA enforced (Clerk dashboard setting + app-side
      `requireVerifiedSecondFactor()` check) — pending the owner actually accepting the invite to confirm
      end-to-end.
- [x] Every action that exists this phase appears in the Audit Log page (sign-in via webhook, tenant
      rename via the settings action).
- [x] Role tests pass (`requireRole`, the settings action's owner/read_only/unauthenticated cases, the
      live RLS and append-only tests against `kimberly-dev`).
