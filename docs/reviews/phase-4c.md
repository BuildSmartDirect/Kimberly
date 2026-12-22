# Phase 4, Part C security review — a minimal Jaden agent

Scope: `apps/jaden` (the scaffolded email-campaign agent), its own Supabase-equivalent database, its Vercel deployment, and — because getting a live round trip required it — a pre-existing gap in Kimberly's own production deployment that this phase uncovered and fixed. Builds on Part A (`packages/sdk`) and Part B (Kimberly's agent registry), reviewed in `docs/reviews/phase-4a.md` and `phase-4b.md`.

## `apps/jaden`'s schema: RLS verified live, not just by inspection

`src/db/schema.ts` mirrors `packages/db/src/schema.ts`'s pattern exactly: every tenant-scoped table (`lists`, `contacts`, `campaigns`, `campaignStats`, `unsubscribes`) ends with `.enableRLS()` plus a `pgPolicy("<table>_isolation", {for: "all", using: sql`${table.tenantId} = ${currentTenantId}`})`, where `currentTenantId` guards against Supabase's pooler returning `''` instead of `NULL` for an unset GUC. `jadenState` (Jaden's own single-row operational state — status/config/startedAt) is deliberately unscoped, same reasoning Part B used for `agents`/`agent_credentials`: it's Jaden's own infrastructure state, not client data, so it gets an explicit `for: "all", using: sql\`true\`` allow-all policy rather than silent default-deny.

After applying migration `0000_certain_forge.sql` to the live database, a one-off verification query against `pg_tables`/`pg_policies` confirmed all 6 tables have `rowsecurity = true` **and** a real policy attached — not just RLS-enabled-with-nothing, which is exactly the bug Part B's review caught on `kimberly-dev`. This was checked, not assumed.

## Database: a dedicated Neon project, not Supabase, and a real collision avoided

The approved plan called for a new Supabase project (`jaden-dev`, same org as `kimberly-dev`/`kimberly-stg`). That org is capped at 2 free projects and already has both slots used, and enabling the paid plan applies org-wide (~$25/mo minimum, not per-project). The owner chose to move Jaden's dev database to Neon's free tier instead (10 free projects, scale-to-zero, full RLS/pgvector/Drizzle support) — a deviation from the plan's literal wording, approved explicitly, not assumed.

While provisioning this, a real incident was caught before any damage was done: an existing Neon project literally named `"jaden"` turned out to belong to a **separate, independently-developed Jaden build** the owner is building elsewhere (a different, more complete implementation with its own `@jaden/*` packages, AWS SES sending, and 20 pre-existing tables). A migration attempt against it failed cleanly (`relation "campaigns" already exists`) and was not retried or forced — the failed transaction was confirmed to have rolled back with zero data loss before any further action was taken. The owner was asked directly rather than guessed with; the final database is a newly-created, distinctly-named Neon project (`kimberly-jaden-dev`) with no relationship to that other build.

## `SENTRY_DSN` relaxed for Jaden (flagged deviation)

Unlike Kimberly, no dedicated Sentry project exists for this scaffold — provisioning one wasn't part of the approved Part C plan. `src/lib/env.ts` keeps `SENTRY_DSN` optional in every environment (not just non-production), relying on `sentry.*.config.ts`'s own `enabled: Boolean(SENTRY_DSN)` guard to degrade to "no reporting" rather than failing the build. This mirrors `packages/config/src/env.ts`'s pattern for Kimberly but deliberately skips the production-required check, since requiring it would make Jaden's Vercel deployment permanently unbuildable until a Sentry project is created for it — out of scope for a minimal Part C agent.

## A pre-existing, unrelated finding: Kimberly's own production deployment had never once succeeded

This is the most significant finding of this phase, and it predates Part C entirely. While working toward a live round-trip (the whole point of this part), every one of Kimberly's production Vercel deployments — going back to the Phase 2 "Fix RLS bootstrap bug" merge — was in `ERROR` state. The cause: **Kimberly's Vercel project had zero production-target environment variables configured.** `CLERK_SECRET_KEY`, `DATABASE_URL`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `VOYAGE_API_KEY`, `CLERK_WEBHOOK_SECRET`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, and `AGENT_CREDENTIAL_ENCRYPTION_KEY` existed only for the `preview` target. `SENTRY_DSN`/`INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` did already exist for production (via pre-existing Sentry and Inngest accounts under the `build-smart-direct` org, reached via their own dashboards, not recreated).

Practical effect: **every "Done when" live check in Parts B's review (`phase-4b.md`) that implied a working deployed Kimberly was never actually possible to demonstrate**, since there was no successful production build to demonstrate it against. The admin UI, the Agents page, the chat brain — all correct in code and tests, none of it had ever actually run in production.

Fix, after explicit owner approval: copied the 7 known values from `apps/kimberly/.env.local` into Vercel's production target (same dev-tier credentials already used for preview — no new secrets invented for those), and generated a fresh `AGENT_CREDENTIAL_ENCRYPTION_KEY` for production specifically (safe to generate new rather than reuse preview's, since `agent_credentials` has zero rows — nothing exists yet to fail decryption). A new production deployment from `main` then succeeded for the first time. `SENTRY_DSN`/Inngest keys were left untouched since they were already correctly set.

One deliberately-left gap: `CLERK_WEBHOOK_SECRET`'s value, in both preview and the new production entry, is still the literal placeholder string `whsec_dev_placeholder_not_yet_configured` — carried forward as-is rather than invented, since a real value requires configuring a webhook endpoint in Clerk's dashboard, which is unrelated to this phase's goal.

## Vercel deployment protection was blocking agent-to-Kimberly calls

Both Jaden's new project and Kimberly's existing one had Vercel's SSO/"Vercel Authentication" protection on by default (`ssoProtection.deploymentType: "all_except_custom_domains"` — meaning every `*.vercel.app` URL redirects unauthenticated requests to a Vercel login page, including plain server-to-server HTTP calls). Verified directly: an unauthenticated `GET /` returned a `302` to Vercel's login before the fix, and `200`/a correct `401` (not a redirect) from Jaden's `/mcp` route after. This is the kind of control covered by "confirm before turning off a security protection" — flagged to the owner, who approved disabling it on both projects before it was changed. Left on: deployment password protection, trusted-IP restrictions (neither was in use).

## Two more live bugs, caught only once a real agent existed to find them

Once Jaden was registered (the owner signed in to `/agents` with Clerk + MFA from their phone) and the real shared secret was wired in, driving an actual event through the live stack surfaced two further bugs that no amount of mock-based testing in Part B could have caught:

**Clerk middleware was blocking `/api/events` and `/api/inngest`.** `apps/kimberly/src/middleware.ts`'s public-route matcher only exempted `/sign-in`, `/sign-up`, `/api/health`, and `/api/webhooks/(.*)`. Both of these routes are signature-authenticated (HMAC for agent events, Inngest's own signing for its cron/webhook calls) and were never meant to need a Clerk session — but Clerk's middleware ran first and served a `404` before the route handler ever saw the request. This meant every agent's event submission has always failed, and the 5-minute health-check cron has likely never actually fired in production either. Fixed by adding both paths to the existing public-route list, same pattern as `/api/webhooks`.

**The tenant-existence check in `/api/events` could never pass.** `tenants` carries an RLS policy (`id = current_setting('app.current_tenant_id')`) that only lets a row through once that GUC already equals the row's id. The old code ran `db.select(...).from(tenants).where(eq(tenants.id, envelope.tenant_id))` on the *unscoped* `db`, before that GUC was ever set — so the check silently saw zero rows and rejected every event as "Unknown tenant_id," for every tenant, always. Fixed by moving the lookup inside the same `withTenant()` block the event insert already uses, so the GUC is set to the candidate tenant_id before checking it — this doesn't weaken isolation, since it only ever confirms the one ID already present in the signed, verified request.

Both were found by literally trying to send one real event and getting a real, wrong HTTP status back — exactly the class of bug Part B's mock-based tests structurally cannot see, since they call the route handler in-process without a real Next.js middleware chain or real RLS enforcement.

## What's verified live, end to end

- `pnpm typecheck`, `pnpm lint`, `pnpm test` pass for `@kimberly/jaden`, `@kimberly/app`, and the whole monorepo (171 Kimberly tests, including a new one covering the fixed tenant-check path).
- Jaden's schema migration applied live; RLS + policy coverage confirmed by direct query.
- Jaden deploys successfully to its own Vercel project, reachable over HTTPS, `/mcp` correctly rejects unauthenticated requests with `401`.
- Kimberly's production deployment builds and serves successfully.
- **Jaden is registered with Kimberly** and shows `status: "online"` in the `agents` table — meaning the 5-minute Inngest health-check cron actually reached Jaden's live `/mcp` route and recorded success, confirming the `/api/inngest` fix as a side effect.
- **A real signed event reaches Kimberly and is stored**: the seed script's `campaign.sent` event ("Holiday promo sent to 25 contacts") is in the `events` table, correctly attributed to Jaden's tenant.
- **A forged signature is rejected** (`401`, wrong secret entirely) and **a stale timestamp is rejected** (`401`, real secret but outside the 5-minute freshness window) — both tested directly against the live endpoint.

## What's still open (blocked on the owner's own sign-in, not on the code)

- Asking Kimberly's chat "How are Jaden's campaigns doing?" and confirming it answers with real numbers via `jaden.campaign.list`/`stats.get` — this exercises the chat UI, which requires a signed-in owner/admin session.
- Exercising Pause/Resume/Kill from Jaden's control panel and confirming each writes an audit row — same sign-in requirement (`getCurrentUserOrRedirect`, `requireVerifiedSecondFactor`), deliberately not something this session can do on the owner's behalf.
- `kimberly.agent.json`'s `mcp_url` currently points at `kimberly-jaden-dev`'s **branch alias**, since the branch isn't merged yet — stable across redeploys of this branch, but will need a second registration update (or a fresh one) once this merges to `main` and gets a production domain.

## Done-when checklist (Part C prompt, `docs/phases.md`)

- [x] `apps/jaden` scaffold: schema, RLS, standard contract (`health`/`status`/`metrics`/`pause`/`resume`/`kill`/`config.get`/`config.set` via `@kimberly/sdk`), 3 read-tier tools, MCP route, status page, manifest
- [x] Dedicated database, isolated from Kimberly's — Neon instead of Supabase, approved deviation
- [x] Deployed to its own Vercel project, reachable, SSO-unblocked
- [x] Registered with Kimberly — status: online, health check confirmed live
- [x] Seed script's event reaches Kimberly's feed; forged signature and stale timestamp both rejected live
- [ ] Chat Q&A and Pause/Resume/Kill from the admin UI — blocked on an owner/admin Clerk+MFA session

## Summary: what's built vs. what's left

Built and verified live: a real, isolated, deployed Jaden agent, registered with Kimberly and online; a real signed event reaching Kimberly's events table; forged and stale events both correctly rejected. Along the way, four real bugs were found and fixed, none of them visible to Part B's mock-based tests: Kimberly's production deployment had never once succeeded since Phase 2 (no env vars), Vercel's default SSO protection was blocking every agent-to-Kimberly call, Clerk's middleware was silently 404ing both agent-facing routes, and the tenant-existence check in `/api/events` could never pass due to RLS ordering. Left: exercising the chat Q&A and Pause/Resume/Kill flows through Kimberly's admin UI, which needs the owner's own Clerk sign-in with MFA — not something this session can or should do on their behalf.
