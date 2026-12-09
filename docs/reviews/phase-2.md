# Phase 2 security review — Talk to Kimberly (text chat)

Scope: `packages/db` (three new tables: `conversations`, `messages`, `owner_profile`), `apps/kimberly/src/brain`
(model resolution, pricing, system prompt, conversation summary, the streaming chat call), `apps/kimberly/src/lib`
(the new chat rate limiter), the `/api/chat` route, the Chat page and its server actions, and the Settings page's
new owner-profile/model forms. Reviewed against `CLAUDE.md`'s security rules, same as Phase 1.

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
- **Pre-existing finding, not introduced by this phase**: `renameTenantAction` and `SettingsPage`'s tenant lookup
  (both from Phase 1) call `db.select()/db.update()` directly, without `withTenant()`. Since `kimberly_app` does
  not have `BYPASSRLS` (confirmed directly against the dev database: `rolbypassrls = false`), the RLS policy's
  `USING` clause evaluates against an unset `current_setting('app.current_tenant_id', true)` — i.e. `NULL` — so
  these queries likely match zero rows against a real RLS-enforced connection. Phase 1's tests never caught this
  because the hand-rolled fake `db` doesn't model RLS at all. This phase's own new code was written to always use
  `withTenant()` specifically to avoid repeating this, but the Phase 1 code itself is out of this phase's scope to
  fix without asking first — flagging it for a follow-up.

## Auth and permissions

- **Chat is intentionally open to all four roles** (owner, admin, staff, read_only) — confirmed with the owner
  before building: it's the signed-in user's own conversation, not an admin action. Every chat route/action still
  calls `requireVerifiedSecondFactor()` + `requireRole()` independently (deny by default), and every conversation
  action additionally scopes its `WHERE` clause to `userId = actor.id`, so one tenant member can't rename or
  archive another member's conversation even though both are in the same tenant. Settings' profile/model actions
  stay owner/admin-only, matching the existing `renameTenantAction` tier.
- **`/api/chat` isn't in `middleware.ts`'s public-route list**, so Clerk's `auth.protect()` already blocks an
  unauthenticated request before the handler runs; the route's own `auth()`/`requireRole()` call is defense-in-depth
  on top of that, matching the existing `settings/actions.ts` convention of every entry point re-checking
  independently rather than trusting the layer above it.
- **A conversation lookup is always scoped by both `id` and `userId`** before any read/write — a 404, not a 403,
  on someone else's conversation id, so the response doesn't confirm or deny that an id exists for another user.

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
- **`calculateCostCents()` ships with placeholder zero pricing** (`brain/pricing.ts`) and logs a warning for any
  model missing from the table rather than guessing a number or throwing. This means the dashboard's "AI cost this
  month" figure reads $0.00 until real USD-per-million-token rates are filled in from Anthropic's pricing page —
  called out below as a real gap, not hidden behind a plausible-looking default.

## Secrets and environment

- `ANTHROPIC_API_KEY` is required in `packages/config/src/env.ts` (same tier as `CLERK_SECRET_KEY`), with a test
  confirming `loadEnv()` rejects its absence. `AI_MODEL` is optional (ops-level fallback only).
- Both new env vars were added to **all three places** a Turborepo + CI env var needs declaring — `env.ts`,
  `turbo.json`'s `build.env` **and** `test:e2e.env` arrays, and `.env.example` — specifically because Phase 1 lost
  real time to this exact gap (3 separate CI failures before all three were in sync). Not yet added as a GitHub
  Actions secret or a Vercel env var; see "Known gaps."
- No real secret was committed. `apps/kimberly/.env.local` and `packages/db/.env` stay gitignored and untouched by
  this phase's commits.

## Dependencies

- `ai` (`^7.1.1`), `@ai-sdk/anthropic` (`^4.0.115`), `@ai-sdk/react` (`^4.0.196`) — the Vercel AI SDK and Anthropic
  provider `CLAUDE.md`'s stack table already mandates; versions resolved against the live npm registry rather than
  guessed.
- `zod` bumped from `^3.24.0` to `^3.25.76` in both `apps/kimberly` and `packages/config` (kept in sync so pnpm
  doesn't dedupe two major-compatible-but-different zod versions) — required by `ai`/`@ai-sdk/anthropic`'s peer
  dependency range (`^3.25.76 || ^4.1.8`). Confirmed via `pnpm why zod` that the whole workspace now resolves to a
  single `zod@3.25.76`.
- `server-only` added as a real, direct dependency. It was already imported (bare `import "server-only"`) in three
  Phase 1 files without ever being an installed package — working only because Next.js's bundler auto-aliases that
  literal string at build/dev time. Installing the real package is Next.js's own documented setup step, and was
  needed here because this phase's new unit tests import `brain/conversation-summary.ts` and `lib/rate-limit.ts`
  directly (unmocked), which Vitest — unlike Next's bundler — has no special-case for. A Vitest-only alias
  (`src/test/server-only-stub.ts`) covers the remaining gap: the real package always throws when `require`d
  directly outside a bundler, by design, so it still can't be loaded as-is under plain Node/Vitest.
- `pnpm` flagged `ai` as requesting an unapproved "skills" permission (`pnpm approve`). I didn't find a declared
  manifest for what that permission actually grants, and approving an unverified new permission type blind isn't
  something to do without understanding it first — left unapproved. It didn't block install, build, typecheck,
  lint, or test; flagging for the owner to look at before treating it as settled.

## Known gaps / deferred, with reasons

- **Migrations `0002`/`0003` are written but not yet applied to the dev database.** Applying them needs a
  superuser-equivalent connection to the Supabase project (the documented direct host is IPv6-only and unreachable
  from this build environment, the same gap Phase 1 hit for its own migrations); the pooled-connection workaround
  used in earlier sessions was blocked by this session's own safety sandbox when attempted against a
  freshly-written, not-yet-reviewed migration. **The owner needs to run `pnpm --filter @kimberly/db db:migrate`
  themselves** (with `DIRECT_URL` set to a reachable connection string) before any of this phase's features will
  work against a real database.
- **No end-to-end verification against a real model.** `ANTHROPIC_API_KEY` hasn't been provided yet (the owner's
  own account/billing — not something this session can create). Everything up to the model call is covered by unit
  tests with the AI SDK call itself mocked out; the actual streaming reply, token accounting, and cost calculation
  on a real response are unverified until a key is supplied and the migrations above are applied.
- **`MODEL_PRICING` is all placeholder zeros** — see "Rate limiting and cost tracking" above.
- **No Playwright e2e coverage added this phase** — same host memory constraints noted in Phase 1's review; the
  existing `e2e/health.spec.ts` is untouched and still the only e2e test in the repo.
- **`AVAILABLE_MODELS` only lists Sonnet/Haiku/Opus 5.5**; `claude-fable-5-2` was deliberately left out as a
  creative-writing model, not a fit for an admin assistant — easy to add to the picker later if that changes.

## Done-when checklist

- [ ] You can hold a conversation, close the browser, come back, and continue it. — **Blocked** on the owner
      applying the pending migrations and providing `ANTHROPIC_API_KEY`; the persistence logic itself (history
      load, user-message-first insert, assistant-message-on-stream-finish) is unit tested.
- [x] Kimberly knows who you are from the profile. — `assembleSystemPrompt()` includes the owner profile verbatim
      when present (tested); the Settings page saves it via `updateOwnerProfileAction`, audited.
- [ ] Monthly AI cost shows on the dashboard. — Wired up and will render once messages exist, but will read $0.00
      until real pricing is filled in (see above).
