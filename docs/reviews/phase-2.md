# Phase 2 security review — Talk to Kimberly (text chat)

Scope: `packages/db` (three new tables: `conversations`, `messages`, `owner_profile`; two follow-up RLS migrations
from the bootstrap/pooler fix below), `apps/kimberly/src/brain` (model resolution, pricing, system prompt,
conversation summary, the streaming chat call), `apps/kimberly/src/lib` (the new chat rate limiter), the `/api/chat`
route, the Chat page and its server actions, the Settings page (owner-profile/model forms, merged with the
pre-existing tenant-name form), and the new `/account` page. Reviewed against `CLAUDE.md`'s security rules, same as
Phase 1.

## Schema and database access

- **All three new tables have `tenant_id` and an RLS policy**, same pattern as `tenants`/`users`/`audit_log`:
  `pgPolicy(..., { for: "all", using: tenantId = current_setting('app.current_tenant_id') })` + `.enableRLS()`.
  `messages.tenant_id` is denormalized (not joined through `conversations`) for the same reason `audit_log.tenant_id`
  is — so the policy doesn't need a join.
- **`owner_profile` is a real singleton, not just an app convention**: `tenant_id` is the primary key, so Postgres
  itself rejects a second row per tenant.
- **`messages` has no `UPDATE`/`DELETE` grant** for `kimberly_app` (migration `0003`) — nothing in the app ever
  mutates a stored message, so the grant simply isn't there, same append-only-by-grant pattern as `audit_log`
  (minus the trigger, since nothing here claims message history is tamper-evident the way the audit log is).
- **Every new query in this phase's own code goes through `withTenant()`** (chat route, chat actions, settings
  actions, `brain/usage.ts`, `brain/conversation-summary.ts`, `lib/rate-limit.ts`) — verified by reading each call
  site, not just by convention.

### RLS bootstrap bug and pooler GUC poisoning — found and fixed this phase

Two related bugs surfaced during live verification of the Clerk sign-in flow, both now fixed and applied to the dev
database:

1. **Bootstrap chicken-and-egg**: `getCurrentUser()` has to look up a user's row by Clerk ID *before* their
   `tenant_id` is known, so the normal `withTenant()` pattern can't apply at that point — the existing `users`
   RLS policy (`tenant_id = current_setting('app.current_tenant_id')`) can never match on that first query, which
   produced a sign-in redirect loop. Fixed by adding a second session GUC, `app.current_clerk_user_id`, a
   `withClerkUserId()` helper that sets only that GUC, and a new SELECT-only RLS policy
   (`users_self_lookup_by_clerk_id`) scoped to clerk-id matches — deliberately `for: "select"` only, not `"all"`,
   so INSERT/UPDATE/DELETE on `users` still only ever go through the tenant-based policy.
2. **Supabase pooler GUC poisoning**: on a fresh pooled connection, `current_setting('app.current_tenant_id', true)`
   was observed returning `''` (empty string) rather than `NULL` for a GUC nothing had set yet — confirmed directly
   against the pooled `DATABASE_URL` with a standalone reproduction script, and confirmed *not* a role/database-level
   default (`pg_db_role_setting` returns `[]`). Because Postgres evaluates **every** permissive RLS policy on a
   table and OR-combines them (it does not short-circuit on the policy that would actually grant access), this
   `''::uuid` cast threw and aborted the query even when the *other*, matching policy's condition was satisfied —
   including for the new `users_self_lookup_by_clerk_id` policy above. Fixed by changing the shared `currentTenantId`
   SQL fragment in `schema.ts` to `nullif(current_setting('app.current_tenant_id', true), '')::uuid`, which covers
   all six tenant-isolation policies that reference it, independent of which code path or connection state triggers
   the empty string.

Both fixes are applied to the dev Supabase project (migrations `users_self_lookup_by_clerk_id` and
`nullif_guard_current_tenant_id`) and verified: the sign-in loop is gone, and a direct repro of the original crash
(bare `db.select()` with no GUCs set on a brand-new connection) now returns `[]` instead of throwing.

### Pre-existing Phase 1 RLS gap — found and fixed this phase

Phase 1's `renameTenantAction` and `SettingsPage`'s tenant lookup called `db.select()`/`db.update()` on `tenants`
directly, without `withTenant()`. Flagged as a risk in an earlier draft of this review and then directly reproduced
via live testing: the "Tenant name" field always rendered blank (RLS silently returned zero rows) and saving it
silently no-op'd (RLS blocked the UPDATE from matching any row, but Drizzle's `.update()` without `.returning()`
doesn't throw on a zero-row update, so the action still reported success). Fixed by wrapping both queries in
`withTenant()`, and — since the owner wanted one save action instead of two — merged the tenant-name field into the
same form and server action as the owner-profile field (`BusinessInfoForm` / `updateBusinessInfoAction`), writing
a separate audit entry only for whichever field actually changed. Verified live and via the audit log: the field now
reads and saves the real value, and a `tenant.rename` audit row only appears when the name itself changed.

## Auth and permissions

- **Chat is intentionally open to all four roles** (owner, admin, staff, read_only) — confirmed with the owner
  before building: it's the signed-in user's own conversation, not an admin action. Every chat route/action still
  calls `requireVerifiedSecondFactor()` + `requireRole()` independently (deny by default), and every conversation
  action additionally scopes its `WHERE` clause to `userId = actor.id`, so one tenant member can't rename or
  archive another member's conversation even though both are in the same tenant. Settings' profile/model/tenant-name
  actions stay owner/admin-only.
- **`/api/chat` isn't in `middleware.ts`'s public-route list**, so Clerk's `auth.protect()` already blocks an
  unauthenticated request before the handler runs; the route's own `auth()`/`requireRole()` call is defense-in-depth
  on top of that, matching the existing `settings/actions.ts` convention of every entry point re-checking
  independently rather than trusting the layer above it.
- **A conversation lookup is always scoped by both `id` and `userId`** before any read/write — a 404, not a 403,
  on someone else's conversation id, so the response doesn't confirm or deny that an id exists for another user.
- **MFA-incomplete users no longer loop**: `getCurrentUserOrRedirect` previously sent an `MfaRequiredError` back to
  `/sign-in`, which loops forever for a user who is already signed in but hasn't finished MFA enrollment. Now
  redirects to a new `/account` page (Clerk's own `<UserProfile>`), specifically `/account/security`, where the user
  can actually complete MFA setup.

## Prompt-injection / untrusted-data boundary

- **`owner_profile.content` and the recent-conversations summary are treated as trusted**, not wrapped as untrusted
  data in the system prompt. This is intentional for this phase: both are first-party (owner-authored, or
  Kimberly's own prior output), not external content. The untrusted-data wrapping `CLAUDE.md` requires starts in
  Phase 3, once uploaded documents and other outside text enter the prompt — noted explicitly in
  `brain/system-prompt.ts`'s own comment so it isn't forgotten when that phase starts.
- The end user's own chat message is sent to the model as a normal user turn (not embedded into the system prompt),
  so there's no path for a message to impersonate a system instruction via string concatenation.

## Rate limiting and cost tracking

- **`checkChatRateLimit()` has no new infrastructure dependency** — it counts this user's own `role='user'`
  messages in the last 10 minutes (capped at 20) using the `messages` table that already exists, joined through
  `conversations` for ownership. Tested at the boundary (`lib/rate-limit.test.ts`): allowed under the limit, blocked
  at and over it.
- **`calculateCostCents()` now uses real published pricing** (`brain/pricing.ts`), sourced from claude.com/pricing's
  base (non-batch, non-cached, global) tier as of 2026-12-10: Haiku 5.5 $0.10/$0.50, Sonnet 5.5 $2/$10, Opus 5.5
  $4/$20 per million input/output tokens. Haiku's higher >100K-token-prompt tier isn't modeled — chat requests stay
  well under that — flagged in-code to revisit if a long-context use case is added. An unknown model still logs a
  warning and records `costCents: 0` rather than guessing or throwing. Note: a message's cost is computed once at
  insert time, so messages sent before this fix was deployed keep their recorded $0 cost — the dashboard figure is
  only accurate for messages sent after real pricing went live.

## Secrets and environment

- `ANTHROPIC_API_KEY` is required in `packages/config/src/env.ts` (same tier as `CLERK_SECRET_KEY`), with a test
  confirming `loadEnv()` rejects its absence. `AI_MODEL` is optional (ops-level fallback only). A real key is now
  present in local `.env.local` (checked for presence, not logged) and chat has been verified end-to-end against
  the real Anthropic API.
- Both new env vars were added to **all three places** a Turborepo + CI env var needs declaring — `env.ts`,
  `turbo.json`'s `build.env` **and** `test:e2e.env` arrays, and `.env.example`.
- No real secret was committed. `apps/kimberly/.env.local` and `packages/db/.env` stay gitignored and untouched by
  this phase's commits. `.claude/` (local dev-server launch config, hardcoded to this machine's path) was added to
  `.gitignore` rather than committed.

## Dependencies

- `ai` (`^7.1.1`), `@ai-sdk/anthropic` (`^4.0.115`), `@ai-sdk/react` (`^4.0.196`) — the Vercel AI SDK and Anthropic
  provider `CLAUDE.md`'s stack table already mandates; versions resolved against the live npm registry rather than
  guessed.
- `zod` bumped from `^3.24.0` to `^3.25.76` in both `apps/kimberly` and `packages/config` (kept in sync so pnpm
  doesn't dedupe two major-compatible-but-different zod versions) — required by `ai`/`@ai-sdk/anthropic`'s peer
  dependency range. Confirmed via `pnpm why zod` that the whole workspace resolves to a single `zod@3.25.76`.
- `server-only` added as a real, direct dependency, matching Next.js's own documented setup step.
- `pnpm` still flags `ai` as requesting an unapproved "skills" permission (`pnpm approve`) — unchanged from the
  earlier draft of this review, still left unapproved pending the owner's own look. Doesn't block install, build,
  typecheck, lint, or test.

## Known gaps / deferred, with reasons

- **No end-to-end Playwright e2e coverage added this phase** — same host memory constraints noted in Phase 1's
  review; the existing `e2e/health.spec.ts` is untouched and still the only e2e test in the repo.
- **`AVAILABLE_MODELS` only lists Sonnet/Haiku/Opus 5.5**; `claude-fable-5-2` was deliberately left out as a
  creative-writing model, not a fit for an admin assistant — easy to add to the picker later if that changes.
- **Audit log for `user.sign_in` only fires once the app is deployed somewhere Clerk's webhook can reach** —
  confirmed as expected behavior, not a bug: Clerk's `session.created` webhook can't reach `localhost` without a
  public tunnel, which isn't configured for local dev.

## Done-when checklist

- [x] You can hold a conversation, close the browser, come back, and continue it. — Verified live: sent two
      messages, reloaded the page, both messages were still present.
- [x] Kimberly knows who you are from the profile. — `assembleSystemPrompt()` includes the owner profile verbatim
      when present (tested); the Settings page saves it via `updateBusinessInfoAction`, audited, and verified live.
- [x] Monthly AI cost shows on the dashboard. — Verified live (currently $0.00, correctly — see cost-tracking note
      above on why past messages keep their pre-real-pricing recorded cost).
