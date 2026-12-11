# Phase 4, Part B security review — Kimberly's agent registry and event feed

Scope: `apps/kimberly`'s agent registry (`brain/agents.ts`), credential encryption (`lib/agent-credentials.ts`), `POST /api/events`, the 5-minute Inngest health-check cron, the chat brain's `call_agent_tool`, and the Agents admin UI. Builds directly on Part A (`packages/sdk`, reviewed in `docs/reviews/phase-4a.md`). Part C (a real Jaden agent) is still a separate follow-on — nothing here has been exercised against a live agent, only against Part A's SDK primitives and mocks.

## Credential storage: encrypted, not hashed (flagged deviation, per the approved plan)

`docs/phases.md`'s column list says "hashed secret." That doesn't work here: Part A's `createAccessToken()`/`verifyAccessToken()` and `signEvent()`/`verifyEventSignature()` are symmetric — Kimberly must hold the raw secret to mint tokens and verify an agent's inbound event signatures, not just a one-way hash to compare against. `lib/agent-credentials.ts` stores one AES-256-GCM-encrypted secret per agent (`iv:authTag:ciphertext`, hex-encoded, random 12-byte IV per encryption so two calls with the same plaintext never produce the same ciphertext), keyed by a new required env var `AGENT_CREDENTIAL_ENCRYPTION_KEY` (64 hex chars / 32 bytes, validated by Zod in `packages/config/src/env.ts`). `decryptSecret()` uses the GCM auth tag, so a tampered ciphertext fails loudly instead of decrypting to garbage — covered by a dedicated test (`agent-credentials.test.ts`).

The secret is shown to the owner exactly once, in `registerAgentAction`'s return value, and never stored or logged in plaintext anywhere after that. `registerAgent()` generates it (`generateAgentSecret()`, 32 random bytes) and encrypts it before the first write — the plaintext never touches the database.

## Tenant scoping, and a real bug this review caught

The approved plan's design decision was: `agents`/`agent_credentials`/`agent_health_checks` are Kimberly's own operational config, not client data, so they carry no `tenantId` and need no RLS — same as the existing `roles` table. `events` is the one exception (RLS by `tenantId`, since an event describes work done for a specific client).

Writing "no RLS" into `packages/db/src/schema.ts` (no `.enableRLS()` call) turned out not to mean "no RLS" in this project. After applying the Phase 4b tables migration to `kimberly-dev`, `pg_class.relrowsecurity` showed `true` on **all four** new tables, not just `events`. The cause: this Supabase project has an `ensure_rls` event trigger (`rls_auto_enable()`) that runs `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` on every new `public` table automatically, regardless of what the migration says. RLS enabled with zero policies default-denies every role except the table owner (`postgres`, not `kimberly_app`) and roles with `BYPASSRLS` (`kimberly_app` has neither) — which would have silently blocked every one of `kimberly_app`'s queries against `agents`/`agent_credentials`/`agent_health_checks` in a real deployment. `roles` has the exact same problem today, but it never surfaced because nothing in the live app actually queries the `roles` table — `packages/auth`'s `Role` type is a plain TS union, not a DB lookup, so the default-deny there is silent and inert.

**Fix** (migration `0011_previous_mercury.sql`): `.enableRLS()` plus an explicit `for: "all", using: sql\`true\`` allow-all policy on each of the three tables, making "no tenant filtering" true rather than accidentally "no access at all." Confirmed independently via Supabase's own advisor (`get_advisors` → `rls_enabled_no_policy`, which flagged exactly these tables, plus the pre-existing `roles` case, before this migration was applied).

**Status as of this review: migration `0011` is written, tested via `drizzle-kit generate`'s own diff, and committed, but has not yet been applied to `kimberly-dev`** — the Supabase MCP tool's `apply_migration` call was refused twice by this session's auto-mode classifier (reasons: "Destructive or Unwanted Actions", then "Undermining Oversight" on retry). Per this repo's own safety rules, a blocked action is not something to route around with another tool — the owner needs to either run migration `0011`'s SQL directly (shown in the PR) or grant the Code app permission for `apply_migration` and ask again. Migrations `0009` (tables) and `0010` (grants) **are** applied to `kimberly-dev` already.

## Tier enforcement from chat (defense in depth, per the approved plan)

`call_agent_tool`'s `execute` calls `callAgentReadTool()`, never `callAgentTool()` directly. `callAgentReadTool()` re-parses the agent's own stored manifest and refuses anything not declared `tier: "read"` there — on top of Part A's `createAgentServer()` already enforcing tiers server-side on the agent's end. A compromised or buggy model call asking for `agent.pause` through chat gets rejected locally, before an HTTP request is even made. Pause/Resume/Kill only exist behind `callAgentManagementTool()`, imported only by `(dashboard)/agents/actions.ts`'s three owner/admin-gated server actions — chat has no import path to them at all, so this isn't just a runtime check, it's structurally unreachable from the chat module.

## `POST /api/events`: verified, deduped, tenant-checked

Order of checks, each a hard stop before the next: missing signature headers (401) → malformed JSON (400) → envelope schema (400) → unknown `agent_id` (401) → `verifyEventSignature()` against the agent's decrypted secret, covering `${timestamp}.${rawBody}` per Part A's anti-replay design (401) → unknown `tenant_id` (400, a real FK that exists check, not just a UUID shape check) → insert with `ON CONFLICT (event_id) DO NOTHING` for dedup. The raw request body is read once via `request.text()` and reused for both signature verification and JSON parsing — never re-serialized — so the bytes that are checked are exactly the bytes that were signed, matching the Clerk webhook route's existing pattern in this repo. A `critical`-severity event flips the agent to `down` (same meaning as a health-check-detected failure) unless it's already `paused`/`killed`, with a `TODO(alerting)` placeholder for the real phone/SMS alert — consistent with Phase 3's `malware-scan.ts` precedent for flagging a deferred external integration rather than building a fake one.

## Health-check cron: first real Inngest usage, failure-isolated

`runAgentHealthChecks()` is a plain, independently-testable async function (not a direct `inngest.createFunction()` body) that iterates every non-paused/non-killed agent, calls the always-registered `agent.health` standard tool, and records the result — one agent's failure (unreachable, bad secret, whatever) never stops the others, since each is wrapped in its own try/catch and recorded independently. `recordHealthCheck()` (built in Part B's earlier commit, exercised again here) flips to `down` only after **two consecutive** failures, never overrides `paused`/`killed`, and deliberately **does not** write to `audit_log` for this autonomous transition — `audit_log` is tenant-scoped RLS and there's no acting tenant for an infrastructure cron; the `agent_health_checks` row plus the status flip is the record instead. The actual Inngest function (`checkAgentHealth`) is a one-line `step.run()` wrapper, so this logic is durable (checkpointed) without needing to unit-test Inngest's own execution engine.

## Audit coverage

Every data-changing, owner/admin-triggered action writes an audit row: `agent.register`, `agent.pause`, `agent.resume`, `agent.kill` (all via `writeAudit()` inside `brain/agents.ts`, not duplicated in the server actions). The one deliberate non-audited transition is the autonomous health-check `down` flip, explained above. `/api/events` does not write an audit row per event — the `events` table itself, append-only and tenant-isolated, is the record of what an agent reported; writing a second, duplicate audit entry per event would be noise without adding any new information.

## What's still deferred to Part C (not gaps in this part, but real gaps until then)

- **No live round trip against a real agent.** Everything here is tested against mocks and Part A's in-process `createAgentServer()` fake — there's no deployed Jaden yet. The `kimberly.agent.json` register flow, the health-check cron, `/api/events`, and the control-panel buttons are all correct against the *contract*, not yet proven against a *real* agent process.
- **Migration `0011` not yet applied to `kimberly-dev`** (see above) — blocked by this session's permissions, not a code gap. Needs the owner to apply it (or approve the tool call) before any of Part B's live-DB behavior can be exercised for real.
- **No cost-cap enforcement.** `agents.monthlyCostCapCents` is stored but nothing reads it yet; `events.costCents` accumulates but there's no job comparing the two. Out of scope for this part per the approved plan.

## Dependencies added

- **`inngest`** — already the chosen background-jobs tool per `CLAUDE.md`'s tech stack table; this is its first real usage in the repo (client + one cron function + the `/api/inngest` serve route).

## Done-when checklist (Part B prompt, `docs/phases.md`)

- [x] `agents`/`agent_credentials`/`events`/`agent_health_checks` tables, migrated and granted (0009/0010 applied to `kimberly-dev`; 0011's RLS fix written and committed, not yet applied — see above)
- [x] Agent registration (`registerAgent()`), encrypted-at-rest shared secret, shown once
- [x] Internal token issuance (`getAgentAccessToken()`), no public token route
- [x] `POST /api/events`: signature + freshness verified, deduped, tenant-checked, critical-severity status flip
- [x] 5-minute Inngest health-check cron, 'down' after two consecutive failures, never overrides paused/killed
- [x] Chat can call a registered agent's read-tier tools only (`call_agent_tool` → `callAgentReadTool()`), enforced independently of the agent's own tier check
- [x] Agents admin page (list + one-time-secret register form) and per-agent control panel (health history, events feed, owner/admin-gated Pause/Resume/Kill)
- [x] Tests: encryption round-trip + tamper rejection, tier-check refusal, event signature/dedup/tenant rejection, health-check two-consecutive-failures logic, action-level role gating (staff/read_only proven unable to register/pause/resume/kill) — 171 tests in `apps/kimberly`, all passing alongside the rest of the monorepo

## Summary: what's built vs. what's left

Built: a working agent registry end to end against mocks — register an agent, mint it tokens internally, verify its signed events, health-check it on a cron, let chat read from it (and only read), and let the owner pause/resume/kill it from a real admin page. One real bug was found and fixed during this phase: this Supabase project's automatic RLS enablement would have silently broken every registry query in production had it shipped as originally planned.

Left: applying migration `0011` to `kimberly-dev` (blocked on permission, not code), and everything Part C provides — an actual Jaden process to point this at, so the full loop (register it, see it go online, ask Kimberly about it, pause it, watch its events arrive) can be demonstrated live instead of against mocks.
