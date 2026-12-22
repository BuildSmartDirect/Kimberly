# 0001 — One Kimberly; real Jaden is built in its own repo

**Date:** 2026-12-22
**Status:** Accepted

## Context

Jaden's real functionality (generating emails, text messages, TV ads, and
social media content) is being built in a separate project, in a different
folder on the owner's machine, by a separate Claude Code session — not inside
this monorepo's `apps/jaden`.

That session had, on its own, started building things that only Kimberly
should own: its own `agent_api_keys` table and its own `audit_log` table, and
was reasoning about whether "Kimberly" was integrated with it as if it might
be a different Kimberly than this one.

`docs/kimberly-agent-spec.md` already assumed every agent lives in this same
monorepo (its "Rules for developers," #2 and #12). Building Jaden in a
separate repo is a deliberate exception to that, not an oversight — but it
only works if Kimberly stays singular and Jaden's repo stays a thin client.

## Decision

1. **There is exactly one Kimberly.** It is `apps/kimberly` in this repo
   (`BuildSmartDirect/Kimberly`), deployed at
   `https://kimberly-app-buildsmartdirect.vercel.app`, with its own Supabase
   project. No other project builds its own admin portal, its own
   `agents`/`agent_credentials`/`audit_log`-equivalent tables, or anything
   else that duplicates Kimberly's role as the one central brain.
2. **Real Jaden is built in its own, separate repository.** It must still:
   - Implement the full standard agent contract from
     `docs/kimberly-agent-spec.md` exactly (same tool names, same tiers, same
     event envelope and signing) — that spec is the single source of truth
     for the contract regardless of which repo an agent lives in.
   - Hold only Jaden's own domain data (contacts, campaign/ad/social content,
     send history) and its own credentials for calling *out* to email/SMS/ad
     providers. It never implements an *agents registry* (a table of
     registered agents, Kimberly's own role) — that belongs solely to
     Kimberly's database.
   - Register with the real Kimberly through its real Agents → Register page
     (the owner's own Clerk+MFA session), the same way this repo's Phase 4c
     scaffold did. It never writes directly to Kimberly's database to
     register itself or fake a registration.
   - See the amendment below for `agent_api_keys` and `audit_log`
     specifically — the original version of this decision was wrong about
     both.
3. **This repo's current `apps/jaden` is retired at its Phase 4c scope.** It
   was always a minimal, fake-data, read-only scaffold built only to prove
   Kimberly's agent framework works end to end (see
   `docs/reviews/phase-4c.md`) — not the real agent. `docs/phases.md`'s
   Phase 6 item 7 (adding real `jaden.*` act/approve tools to `apps/jaden`
   here) is cancelled; those tools are added to the separate Jaden repo
   instead, following the same manifest/tier/approval contract.

## Cutover (not yet done)

This repo's placeholder is already registered in Kimberly's `agents` table
under `agent_id = "jaden"` (unique). When the real Jaden is ready to
register, it has to take over that same registration — update the existing
row's `mcp_url`/manifest and issue it a fresh shared secret — rather than
register a second agent under a different ID. Until that cutover happens,
Kimberly's "Jaden" is still this repo's placeholder scaffold, not the real
agent.

## Consequences

- The other repo's session needs this file and `docs/kimberly-agent-spec.md`
  read directly (same machine) rather than re-derived, so the contract never
  drifts between the two codebases.

## Amendment (2026-12-22, same day) — `agent_api_keys` and `audit_log`

The original version of this decision said to just remove both tables.
Jaden's session pushed back, correctly, on review — it read both files
directly rather than acting on the paste, and found two real problems with
that instruction, not just phrasing ones:

- **`agent_api_keys`:** deleting it without replacing it with anything would
  leave Jaden's MCP server with no auth check on incoming calls at all. The
  real mechanism (`packages/sdk/src/token.ts` in this repo) needs no table —
  Kimberly mints a short-lived (≤15 min) symmetric **HS256 JWT** using the one
  shared secret issued at registration (`{ sub: agentId, scope: "agent:" +
  agentId }`, via the `jose` library here); the agent verifies it with that
  *same* shared secret: check the HS256 signature, `sub === agentId`,
  `scope === "agent:" + agentId"`, and that it isn't expired. One secret,
  stored as an env var (e.g. `KIMBERLY_SHARED_SECRET`) and used for both
  verifying inbound tokens and signing outbound events — no key-management
  table needed on Jaden's side. Build this verification first, then remove
  whatever ad-hoc API-key scheme it replaces — never remove the old one before
  the new one is in place and tested.
- **`audit_log`:** Jaden is allowed its own internal log for its own internal
  actions that have nothing to do with Kimberly (e.g. auto-suppressing a
  contact on an SES bounce) — that's Jaden's own compliance concern, not a
  duplicate of Kimberly's central audit trail, and it shouldn't have to depend
  on Kimberly's uptime to log its own routine work. What it must *not* do is
  treat that internal log as the record of Kimberly-directed tool calls —
  Kimberly's own audit log (`packages/logger`, append-only) is the single
  source of truth for those. Anything in Jaden's internal log that's also
  relevant to Kimberly (a bounce-driven suppression, for instance) should
  additionally go out as a signed event matching one of the manifest's
  declared `event_types` (e.g. `contact.unsubscribed`), so Kimberly has
  visibility too — logging it locally is not a substitute for reporting it.

Also raised and accepted: Jaden's actual registered tools in this Kimberly
are prefixed (`jaden.campaign.list`, `jaden.campaign.stats.get`,
`jaden.contacts.count`) — `docs/kimberly-agent-spec.md`'s own illustrative
examples were inconsistent about this (some prefixed by agent id, some not).
Fixed in the spec: tool names are `<agent-id>.<noun>.<verb>`, agent id from
the tool's own manifest.
