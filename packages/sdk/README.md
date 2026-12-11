# packages/sdk

Kimberly SDK: MCP server helpers, standard agent contract, event signing/verification. See `docs/kimberly-agent-spec.md` for the contract this implements, and `docs/reviews/phase-4a.md` for what's built vs. deferred.

- `schemas.ts` — the agent manifest (`kimberly.agent.json`), event envelope, and permission-tier Zod schemas.
- `contract.ts` — the 9 standard contract tools (`agent.health`, `agent.status`, ...), their fixed tiers, and I/O schemas.
- `token.ts` — `createAccessToken()` / `verifyAccessToken()`: short-lived, agent-scoped access tokens for Kimberly → Agent tool calls.
- `event-signing.ts` / `event-client.ts` — `signEvent()` / `verifyEventSignature()` / `sendEvent()`: HMAC-signed, replay-protected Agent → Kimberly events with retry/backoff.
- `agent-server.ts` — `createAgentServer()`: wraps `@modelcontextprotocol/sdk`'s Streamable HTTP transport, auto-registers the standard contract, and enforces bearer-token auth plus tier/approval checks on every call. Build agent-specific tools with `defineTool()`.
