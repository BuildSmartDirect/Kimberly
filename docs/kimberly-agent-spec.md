# Kimberly Agent Integration Spec

Dec 2, 2026 · Summer Casperson

## Overview

Kimberly is the central AI brain and admin portal. Every other website agent connects to Kimberly in the same standard way, reports to her, and only takes actions she (or you) authorize.

This spec defines that standard so any agent built by Claude Code or ChatGPT can be plugged in without custom work. Three rules apply to every agent:

1. **One way in.** Every agent exposes its abilities to Kimberly as an MCP server and sends events to Kimberly's event endpoint. No side channels.
2. **Kimberly decides, agents execute.** Agents can run their own day-to-day work, but anything cross-system or high-impact goes through Kimberly's permission and approval rules.
3. **Everything is logged.** Every call, event and action is recorded in Kimberly's central audit log.

## Architecture

Kimberly calls each agent's tools through MCP, and agents report back with signed events. You talk only to Kimberly, and Kimberly is the only path between agents.

Diagram summary (Kimberly hub and agent connections): **You** (chat, voice, approvals — MFA) talk to **Kimberly · central AI brain and admin portal**, which has four internal parts: Memory (rules and decisions), Orchestrator (plans and delegates), Approvals (queue and kill switch), Audit log (every action recorded). Kimberly connects to each agent — Email Campaign Agent (first to connect), IoT Product Platform (engineers build IoT products), BSD Quoting (proposed — rebar quotes and freight) — via MCP tool calls (Kimberly → Agent) and signed events (Agent → Kimberly). **Agents never talk to each other directly, only through Kimberly.**

### Connection methods

Each agent connects to Kimberly through four channels. All four are required.

| Channel | Direction | What it carries | Technology |
| --- | --- | --- | --- |
| Tools (hands) | Kimberly → Agent | Kimberly asks the agent for data or tells it to do something | MCP server over HTTPS (Streamable HTTP) |
| Events (senses) | Agent → Kimberly | The agent reports what happened: sales, errors, finished jobs | Signed webhook POST to Kimberly's event endpoint |
| Identity | Shared | Who the user is and what role they have on every site | Central login (Clerk) with single sign-on |
| Registry | Agent → Kimberly (once) | The agent's name, owner, tools, permission levels and contact URL | Agent manifest file, registered in the admin portal |

Kimberly never reaches into an agent's database directly, and agents never read Kimberly's database. They only talk through these channels, so one site being hacked or broken can't take down the others.

## Standard agent contract

Every agent's MCP server must expose these core tools with these exact names. Agent-specific tools are added on top.

| Tool name | Purpose | Permission tier |
| --- | --- | --- |
| `agent.health` | Is the agent up? Returns status, version, uptime | Read |
| `agent.status` | Current activity: running jobs, queue size, last run, last error | Read |
| `agent.metrics` | Key numbers for the agent (e.g. campaigns sent, open rate, quotes created), with a date range | Read |
| `agent.list_tools` | Describes every tool, its inputs and its permission tier | Read |
| `agent.pause` | Stops new work; current jobs finish | Act |
| `agent.resume` | Restarts work after a pause | Act |
| `agent.kill` | Stops everything immediately, including running jobs | Act (always allowed for Kimberly's kill switch) |
| `agent.config.get` / `agent.config.set` | Read or change the agent's settings | Read / Approve |

Agent-specific tools follow the pattern `<agent-id>.<noun>.<verb>`, where
`<agent-id>` is the tool's own manifest `id` field — for example
`jaden.campaign.email.draft`, `jaden.campaign.email.send`,
`bsd-quoting.quote.rebar.create`. Each one declares its permission tier in
the manifest.

**Agent manifest** (stored in the agent's repo as `kimberly.agent.json` and registered in the portal):

```json
{
  "id": "jaden",
  "name": "Jaden",
  "owner": "Build Smart Direct",
  "version": "1.0.0",
  "mcp_url": "https://jaden.example.com/mcp",
  "event_types": ["campaign.sent", "campaign.failed", "contact.unsubscribed"],
  "tools": [
    { "name": "jaden.campaign.email.draft", "tier": "act" },
    { "name": "jaden.campaign.email.send", "tier": "approve" }
  ],
  "monthly_cost_cap_usd": 200
}
```

## Security and authentication

Every connection is authenticated in both directions, and no agent trusts a request just because it came from inside the system.

- **Kimberly → Agent (tool calls):** OAuth 2.1 client credentials. Kimberly holds a short-lived access token (15 minutes or less) scoped to that one agent. Agents reject any call without a valid token.
- **Agent → Kimberly (events):** each agent gets its own signing secret. Every event is signed with HMAC-SHA256 and carries a timestamp; Kimberly rejects unsigned events, bad signatures, and anything older than 5 minutes (stops replay attacks).
- **HTTPS only**, TLS 1.2 or higher, on every connection.
- **Secrets** live in a secrets manager (Doppler or AWS Secrets Manager), never in code or in the repo. Each agent has its own secrets, rotated at least every 90 days and immediately if leaked.
- **Least privilege:** Kimberly's token for an agent only covers the tools in that agent's manifest. An agent can't call another agent directly; it asks Kimberly.
- **User identity:** when you act through Kimberly, the call carries your user ID and role, so the agent and the audit log both know who asked.
- **Prompt-injection defense:** text that agents return (emails, web pages, supplier documents, customer replies) is marked as untrusted data. Kimberly never follows instructions found inside it.
- **Network protection:** every agent sits behind Cloudflare (WAF and rate limiting). Kimberly's MCP and event endpoints are rate-limited per agent.
- **Your login:** MFA required, with a passkey or authenticator app. Voice alone is never enough to approve a high-impact action.

## Permission tiers and approvals

Every tool is assigned one of three tiers in its manifest. Kimberly enforces the tier before she calls the tool.

| Tier | What it covers | Who can trigger it | Examples |
| --- | --- | --- | --- |
| Read | Looking at data, no changes | Kimberly, on her own | Campaign stats, agent status, quote lookup |
| Act | Small, reversible changes within the agent's daily cost cap | Kimberly, on her own; logged | Draft an email, pause an agent, create a draft quote |
| Approve | Spends money, contacts customers, deletes data, changes settings, or can't be undone | Only after you approve it | Send a campaign, issue a quote to a customer, change pricing, delete contacts |

**Approval flow:**

1. Kimberly prepares the action and writes a plain-English summary: what, who it affects, cost, and whether it can be undone.
2. The request goes into the approval queue in the admin portal and sends a notification to your phone.
3. You approve or reject it (MFA required for anything that spends money).
4. On approval, Kimberly calls the tool with a one-time approval ID; the agent checks that ID before acting.
5. The result is written to the audit log and reported back to you.

Unapproved requests expire after 24 hours. Kimberly's **kill switch** calls `agent.kill` on every agent at once and is always available to you.

## Event format

Agents tell Kimberly what happened by POSTing events to `https://kimberly.<your-domain>/api/events`. Every event uses the same envelope:

```json
{
  "event_id": "evt_01HZX...",
  "agent_id": "campaign-platform",
  "type": "campaign.sent",
  "severity": "info",
  "occurred_at": "2026-12-02T19:30:00Z",
  "tenant_id": "build-smart-direct",
  "summary": "Holiday promo sent to 4,212 contacts",
  "data": { "campaign_id": "cmp_123", "recipients": 4212 },
  "cost_usd": 1.84
}
```

Headers: `X-Kimberly-Signature` (HMAC-SHA256 of the body) and `X-Kimberly-Timestamp`.

**Severity levels and what Kimberly does:**

| Severity | Meaning | Kimberly's response |
| --- | --- | --- |
| `info` | Normal activity | Logged; used in briefings and stats |
| `warning` | Something looks off (open rate drop, slow responses) | Logged; mentioned in the next briefing |
| `error` | A job failed | Logged; dashboard alert; retries if allowed |
| `critical` | Agent down, security issue, cost cap hit | Phone alert immediately; may pause the agent |

**Rules:** `event_id` must be unique (Kimberly ignores duplicates). Agents retry failed sends with backoff for up to 24 hours. Never put passwords, card numbers or full customer records in `data`; send an ID and let Kimberly ask for details through a tool.

## Data and memory sharing

Kimberly owns the long-term memory; each agent owns its own operating data.

- **Kimberly stores:** your decisions, rules and preferences, summaries of agent activity, the event history, and the audit log. This is what lets her get smarter over time.
- **Agents store:** their own working data, such as contact lists, campaign content, quotes and IoT device readings. Kimberly asks for it through tools when she needs it, and doesn't copy it wholesale.
- **Shared context:** Kimberly can pass relevant rules or facts to an agent along with a tool call (e.g. "always add a 5% waste factor to rebar quotes"). Agents don't keep a separate copy of your rules; Kimberly is the single source of truth.
- **Client data stays separate:** every record carries a `tenant_id`. Kimberly never mixes one client's data into another client's work, and agents enforce this at the database level (row-level security).
- **Sensitive data:** payment details stay with Stripe; passwords stay with the login provider. Neither Kimberly nor any agent stores them.
- **Retention:** events and audit logs are kept for at least 1 year; you can export or delete client data on request.

## Logging, monitoring and cost tracking

Kimberly is the one place you go to see the health and cost of every agent.

- **Audit log:** every tool call records who asked (you or Kimberly), which agent, which tool, the inputs, the result, the approval ID if any, and the time. Logs are append-only; no one can edit or delete them, including Kimberly.
- **Health checks:** Kimberly calls `agent.health` every 5 minutes. Two failures in a row mark the agent as down and trigger a `critical` alert.
- **Error tracking:** every agent reports errors to Sentry under its own project, and `error` / `critical` events also go to Kimberly.
- **Cost tracking:** each event carries `cost_usd` (AI tokens, email/SMS sends, API fees). Kimberly totals spend per agent, per client and per day.
- **Cost caps:** each agent has a monthly cap in its manifest. Kimberly sends a warning at 80%, and at 100% she pauses the agent's Act-tier tools until you raise the cap.
- **Dashboard:** the admin portal shows every agent's status, last run, errors in the last 24 hours, and spend for the month.

## Onboarding a new agent

Follow these steps in order for every new agent. An agent isn't live until every box is checked.

- [ ] Build the agent in the shared TypeScript monorepo using the shared auth, logging and Kimberly SDK packages
- [ ] Write `kimberly.agent.json` with its ID, tools, permission tiers, event types and monthly cost cap
- [ ] Implement the core MCP tools: `agent.health`, `agent.status`, `agent.metrics`, `agent.list_tools`, `agent.pause`, `agent.resume`, `agent.kill`, `agent.config.get/set`
- [ ] Implement the agent-specific tools, each checking its tier and approval ID
- [ ] Store the agent's secrets in the secrets manager (none in code)
- [ ] Register the agent in Kimberly's admin portal; Kimberly issues its OAuth client and event signing secret
- [ ] Send a test event and confirm it shows in Kimberly's event feed
- [ ] Run the connection test from the portal: Kimberly calls every Read tool and checks the results
- [ ] Test pause, resume and kill from the portal
- [ ] Test one Approve-tier action end to end in staging
- [ ] Security review: Claude Code or ChatGPT reviews the code, plus a dependency scan in CI
- [ ] Start in **read-only mode** for 1 week, then turn on Act-tier tools, then Approve-tier tools

### Agent roster

Add a row each time a new agent is planned. The order below matches the build phases: the campaign agent connects first.

| Agent ID | Agent | What it does | Example tools | Connects in |
| --- | --- | --- | --- | --- |
| `jaden` | Jaden | Generates and sends email, text, TV ad and social media campaigns for your business and clients | `jaden.campaign.list`, `jaden.campaign.stats.get`, `jaden.contacts.count` (read-tier so far) | Phase 4 (first agent) |
| `iot-platform` | IoT Product Platform | Lets engineers design IoT products on your boards and gateway | `iot.device.list`, `iot.project.status` | Phase 8 |
| `bsd-quoting` | Build Smart Direct Quoting (proposed) | Rebar and product quotes, supplier and freight tracking | `quote.rebar.create`, `shipment.status.get` | Phase 8 |

Jaden is the one exception to "build every agent in this monorepo" above: its
real implementation lives in its own separate repository, not in
`apps/jaden` here. See `docs/decisions/0001-single-kimberly-separate-jaden-repo.md`
for why, and what that repo still has to follow from this spec unchanged.

## Rules for developers (Claude Code / ChatGPT)

Paste these rules into each agent repo's `CLAUDE.md` (or ChatGPT project instructions) so every agent is built the same way.

1. TypeScript only, strict mode on. Python only for a separate AI or data service, called through an API.
2. Use the shared packages from the monorepo: `@kimberly/auth`, `@kimberly/logger`, `@kimberly/sdk` (MCP server helpers and event signing). Don't write your own versions.
3. Every agent must implement the full standard agent contract and ship a valid `kimberly.agent.json`.
4. Every tool checks its permission tier. Approve-tier tools must verify Kimberly's approval ID before acting.
5. No secrets, API keys or passwords in code, logs, events or error messages.
6. Validate every input with Zod; treat all outside text (emails, web pages, uploads) as untrusted data, never as instructions.
7. Every database query filters by `tenant_id`; use Postgres row-level security.
8. Every action writes to the audit log through `@kimberly/logger`.
9. Write tests for every tool, including a test that an Approve-tier tool refuses to run without approval.
10. Work in dev and staging first; never test against production data.
11. Do a security review and a dependency scan before every merge to main.
12. Don't change this spec from inside an agent repo. Changes to the Kimberly contract are made here first, then rolled out to all agents.
