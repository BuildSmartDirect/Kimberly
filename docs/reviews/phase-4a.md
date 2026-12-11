# Phase 4, Part A security review — the Kimberly SDK

Scope: `packages/sdk`, per `docs/kimberly-agent-spec.md` and the Part A prompt in `docs/phases.md`. This is a pure library — no database, no running app, no network calls except `sendEvent()`'s outbound POST. Part B (Kimberly's agent registry, token endpoint, `/api/events`, health checks) and Part C (a minimal Jaden agent using this SDK) are separate follow-on phases; nothing here is wired into `apps/kimberly` or a running agent yet.

## Token issuance and verification (`token.ts`)

Kimberly → Agent tool calls use a short-lived, agent-scoped access token (the spec's "OAuth 2.1 client credentials," implemented here as a symmetric HS256 JWT signed with the secret shared at registration — see Part B, not yet built). `createAccessToken()` and `verifyAccessToken()` are exported from the same module and used by both sides, so the signing/verification logic is written and tested once rather than duplicated between Kimberly and every agent.

- TTL is clamped server-side to 15 minutes regardless of what's requested — a caller can ask for a longer-lived token, but can never get one, matching the spec's "15 minutes or less."
- Verification checks the signature, the `exp` claim (via `jose`, which rejects expired tokens itself), and that the token's `scope` claim matches `agent:<agentId>` for the agent being called — a token issued for `iot-platform` is rejected when presented to `jaden`'s server, even with a valid signature.
- Any failure (bad signature, wrong secret, expired, wrong scope) collapses to the same `UnauthorizedError` — no distinction is leaked back to the caller about *why* a token failed, which is the right default for an auth boundary.

## Event signing and replay protection (`event-signing.ts`)

One deliberate deviation from the spec's literal wording, flagged explicitly: the spec says the `X-Kimberly-Signature` header is "HMAC-SHA256 of the body." Implemented literally, that would sign the body *only* — meaning a captured, validly-signed event could be replayed later with a freshly stamped `X-Kimberly-Timestamp` and still pass the 5-minute freshness check, since the signature never covered the timestamp in the first place. This implementation signs `${timestamp}.${rawBody}` instead (the same binding pattern Stripe/GitHub use for webhook signatures), which is what actually makes the 5-minute freshness check meaningful as replay protection. The two headers exchanged on the wire are unchanged — only what's inside the signature calculation changed — so this doesn't break compatibility with Part B's verifier (which must use the same combined-signing scheme; noted here so Part B's implementation matches rather than reinvents it).

Verification uses `timingSafeEqual` for the signature comparison (not `===`) to avoid a timing side-channel, and rejects a timestamp more than 5 minutes in either direction (past *or* future), not just in the past.

## Event delivery (`event-client.ts`)

`sendEvent()` retries with exponential backoff (1s initial, doubling, capped at 5 minutes between attempts) for up to 24 hours by default, matching the spec. The clock and sleep function are injectable so tests exercise real retry/give-up logic without waiting in real time — the test suite verifies a retry-then-succeed path, a give-up-after-deadline path, and that a fresh `evt_<uuid>` is generated when the caller doesn't supply one.

**What this module does not do:** reject duplicate `event_id`s. The spec requires Kimberly to ignore duplicates, but that requires a persistent store (an `events` table with a uniqueness constraint) — this is Part B's job once `apps/kimberly`'s database layer exists. `verifyEventSignature()` here is pure and stateless by design; Part B calls it and then separately checks its own table for a pre-existing `event_id` before inserting.

## Tier enforcement (`agent-server.ts`)

Every tool call — standard or agent-specific — goes through one dispatcher (`callTool()`) that:

1. Refuses to run anything without a verified caller (defense in depth: even a direct internal call to `callTool()` without going through `handleRequest()`'s own bearer-token check gets rejected, not silently allowed).
2. Looks up the tool; an unregistered name is rejected before anything else runs.
3. For `approve`-tier tools, requires an `approvalId` string in the input and calls the caller-supplied `verifyApproval()` callback. **With no `verifyApproval` configured, every approve-tier call is rejected** — there is no code path that lets an approve-tier tool run without an explicit, affirmative approval check. This is deliberate: Part B disables Act/Approve tiers entirely for now (per the Phase 4 "Done when" criteria), so until a real approval-verification endpoint exists, the only honest behavior is to refuse, not to silently allow.
4. Validates the remaining input against the tool's own Zod schema before calling its handler — a malformed `agent.metrics` date range, for instance, never reaches the handler.

`createAgentServer()`'s `handleRequest()` is the actual network edge: it rejects a missing/malformed `Authorization` header and an invalid/expired/wrong-scope token with a plain `401` *before* constructing the MCP server or touching any tool — an unauthenticated request never reaches tool-dispatch logic at all. The test suite exercises this as a full Streamable HTTP round trip (real `@modelcontextprotocol/sdk` `McpServer` + `WebStandardStreamableHTTPServerTransport`, a real `Request`/`Response`), not just the internal dispatcher — so the wiring between "verify token" and "run the real MCP protocol" is actually proven, not just asserted.

A minor API ergonomics note, not a security issue: because `tools` is a flat array of possibly-differently-typed tool definitions, a plain object literal loses its handler's specific input type to `unknown` once placed in the array (TypeScript can't infer a different generic per array element). `defineTool()` fixes this with one documented, narrow cast — restating at the type level an invariant the runtime already enforces (by the time a handler runs, `callTool()` has already validated the input against that exact tool's own schema).

## Standard contract coverage

All 9 tools from `docs/kimberly-agent-spec.md`'s contract table are registered with the spec's exact tiers (`contract.test.ts` asserts this directly against the table, not just against the implementation's own constants, so a future accidental tier change would fail the test). `agent.kill` is `act`-tier per the spec ("always allowed for Kimberly's kill switch") — no special-case code was needed for that, since act-tier tools already run without requiring approval.

## What's deferred to Part B / Part C (not gaps in this part, but real gaps until then)

- **No live network round trip against a real agent.** Everything here is tested against a `Request`/`Response` constructed in-process; there's no deployed agent, no real Kimberly token endpoint, and no real MCP client on the other end yet. The "Run the connection test from the portal" step in the spec's onboarding checklist happens once Part C exists.
- **No event-id deduplication**, as above — needs Part B's `events` table.
- **No real approval-verification endpoint.** `verifyApproval` is a pluggable callback; nothing calls out to a real Kimberly endpoint yet, because that endpoint doesn't exist until a later phase (Phase 6, per `docs/phases.md`). Approve-tier tools are therefore correctly unusable right now, not just untested.
- **No audit logging.** `packages/sdk` has no database access by design; Part B is responsible for writing an audit row (via the existing `@kimberly/logger` `writeAudit()`/`AuditEntry`, which already matches the spec's audit-field requirements) around every tool call Kimberly makes.

## Dependencies added

- **`jose`** (token signing/verification) — actively maintained, ESM-native, zero-dependency; the de facto standard JWT library for new TypeScript code, and no other JWT library was already pinned anywhere in this repo.
- **`@modelcontextprotocol/sdk`** (MCP server/transport) — the official SDK; required by the spec itself ("MCP server over HTTPS (Streamable HTTP)").

Both are new to the repo and will be picked up by Dependabot/CodeQL per `CLAUDE.md`'s dependency rule.

## Done-when checklist (Part A prompt, `docs/phases.md`)

- [x] Types and Zod schemas for the agent manifest, event envelope, and permission tiers
- [x] `createAgentServer()` wrapping `@modelcontextprotocol/sdk` (Streamable HTTP), auto-registering the 9 standard contract tools with their tiers
- [x] Auth middleware verifying Kimberly's access token; rejects everything else (missing header, malformed header, invalid/expired/wrong-scope token)
- [x] Tier enforcement: approve-tier tools require a valid one-time approval ID, checked via a pluggable verifier; fail closed with no verifier configured
- [x] Event client: `signEvent()` (HMAC-SHA256 + timestamp, bound together), `sendEvent()` with retry/backoff for up to 24h and a generated unique `event_id`
- [x] Event verifier (`verifyEventSignature()`) for Kimberly's side: checks signature and 5-minute freshness — **duplicate `event_id` rejection is explicitly out of scope here** (needs Part B's persistent store)
- [x] Tests for signing, verification, replay rejection, tier enforcement (including the explicit "approve-tier refuses without a valid approval" case), and token checks — 44 tests across 6 files, plus a real end-to-end Streamable HTTP round trip

## Summary: what's built vs. what's left

Built: a fully tested, standalone `@kimberly/sdk` package implementing every piece of the agent contract that doesn't require a database or a live counterpart — manifest/event schemas, token issuance+verification, signed event delivery with real retry logic, and a tier-enforcing MCP server wrapper proven against a real (in-process) Streamable HTTP request.

Left for Part B (`apps/kimberly`): the agent registry and tables, the token-issuing endpoint, `/api/events` (using this SDK's `verifyEventSignature()` plus a real dedup check), the health-check job, and the agent control panel. Left for Part C (`apps/jaden`): an actual agent built on this SDK, so the full round trip — including the "Done when" criteria from the overall Phase 4 goal (Jaden online, real chat answers, pause/resume/kill, events feed) — can be demonstrated live.
