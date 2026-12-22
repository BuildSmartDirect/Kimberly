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
     providers. It never implements Kimberly-shaped tables
     (`agent_api_keys`, `audit_log`, an agents registry, etc.) — those
     concepts belong solely to Kimberly's database.
   - Register with the real Kimberly through its real Agents → Register page
     (the owner's own Clerk+MFA session), the same way this repo's Phase 4c
     scaffold did. It never writes directly to Kimberly's database to
     register itself or fake a registration.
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
- Any Kimberly-shaped tables already started in the other repo
  (`agent_api_keys`, `audit_log`) should be removed from there — they're not
  Jaden's to own.
