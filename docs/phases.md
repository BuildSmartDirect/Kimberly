# Kimberly — Build Phases and Claude Code Prompts

How to use this file:

1. Put `CLAUDE.md` in the root of the repo, and this file at `docs/phases.md`.
2. Export the "Kimberly Agent Integration Spec" doc as Markdown and save it as `docs/kimberly-agent-spec.md`.
3. Start a **new Claude Code session for each phase**. Do the "Before you start" items yourself first, then paste the phase's prompt.
4. Don't start the next phase until every "Done when" item is true.

Every prompt below assumes Claude Code has already read `CLAUDE.md`. Each one also tells it to re-read the spec and this file.

---

## Phase 0 — Foundation

**Goal:** an empty but correctly set up monorepo that deploys to a live URL.

**Before you start (you):**
- Create accounts: GitHub, Vercel, Supabase, Clerk, Doppler, Sentry, Anthropic (API key).
- Create an empty private GitHub repo named `kimberly` and clone it to your computer.
- In Doppler, create a project `kimberly` with configs `dev`, `stg`, `prd`.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md fully. We are doing Phase 0 only.

Set up the foundation:
1. Turborepo + pnpm monorepo with the layout in CLAUDE.md (apps/kimberly, packages/config, db, auth, logger, sdk, ui). Empty packages get a placeholder index.ts and a README.
2. packages/config: shared strict tsconfig, ESLint, Prettier, and env.ts that validates all env vars with Zod and fails fast on startup.
3. apps/kimberly: Next.js App Router + Tailwind + shadcn/ui, with a single "Kimberly is online" page and a /api/health route returning status and version.
4. Vitest and Playwright configured, with one passing test each.
5. GitHub Actions CI: install, typecheck, lint, test on every PR. Add Dependabot and CodeQL.
6. Sentry wired into apps/kimberly (DSN from env).
7. A .env.example listing every env var with comments (no real values). Make sure .env* files are gitignored.
8. A README with setup steps, including how to load secrets from Doppler.
9. Fill in the Commands section of CLAUDE.md with the real scripts.

Show me your plan first. Then build it step by step, running typecheck, lint and tests after each step. Finish with a summary and the exact steps I need to do to connect Vercel and deploy.
```

**Done when:**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` all pass locally and in CI.
- The site is deployed on Vercel and `/api/health` answers.
- No secrets are in the repo.

---

## Phase 1 — Secure admin shell

**Goal:** only you can log in; roles exist; every action is recorded.

**Before you start (you):**
- In Clerk: create the application, turn on MFA (required), and add your keys to Doppler.
- In Supabase: create `kimberly-dev` and `kimberly-stg` projects and add the database URLs to Doppler.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 1 only.

Build the secure admin shell:
1. packages/db: Drizzle setup, migrations, and these tables: tenants, users (linked to Clerk user id), roles (owner, admin, staff, read_only), audit_log (append-only: actor, action, target, inputs summary, result, approval_id, ip, created_at). Add RLS policies and make audit_log insert-only at the database level.
2. packages/auth: Clerk integration, role lookup, and a requireRole() helper used by every server action and route. Deny by default.
3. packages/logger: writeAudit() helper plus structured logging. Never log secrets or full request bodies.
4. apps/kimberly: sign-in with Clerk (MFA required for owner/admin), a protected dashboard layout (sidebar: Dashboard, Chat, Memory, Agents, Approvals, Audit Log, Settings; pages can be placeholders), and a working Audit Log page with filters (actor, action, date).
5. Seed script that makes my account the owner of tenant "build-smart-direct".
6. Tests: unauthenticated users are redirected, read_only users can't reach admin actions, audit entries are written for sign-in and settings changes, audit_log rejects UPDATE/DELETE.

Show me the schema and plan before writing migrations. Build in small steps with tests. End with a security review saved to docs/reviews/phase-1.md.
```

**Done when:**
- Only your account can sign in, and MFA is enforced.
- Every action appears in the Audit Log page.
- Role tests pass.

---

## Phase 2 — Talk to Kimberly (text chat)

**Goal:** you can chat with Kimberly, and she remembers past conversations.

**Before you start (you):** add your Anthropic API key to Doppler. Write a short "About me and my businesses" note (Build Smart Direct, Jaden, the IoT platform, how you like answers). You'll paste it into the app.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 2 only.

Build Kimberly's text chat:
1. Tables: conversations, messages (role, content, model, tokens_in, tokens_out, cost_cents), owner_profile (a long text the owner edits).
2. A Chat page with streaming responses using the Vercel AI SDK (Anthropic provider by default; the model name comes from config so it can be swapped).
3. Kimberly's system prompt is assembled from a versioned file in apps/kimberly/src/brain/system-prompt.ts plus the owner_profile. She introduces herself as Kimberly.
4. Conversation history: a sidebar list, continue old chats, rename, archive. Kimberly gets a summary of the last few conversations as context.
5. Settings page: edit the owner profile and choose the model.
6. Track token usage and cost per message and show the month's total on the dashboard.
7. Rate-limit the chat endpoint. Write audit entries for profile and model changes.
8. Tests for the prompt assembly, cost calculation and auth on the chat endpoint.

Plan first, then build in small steps. End with docs/reviews/phase-2.md.
```

**Done when:**
- You can hold a conversation, close the browser, come back, and continue it.
- Kimberly knows who you are from the profile.
- Monthly AI cost shows on the dashboard.

---

## Phase 3 — Memory and knowledge base

**Goal:** Kimberly remembers your rules and decisions and can answer from your documents.

**Before you start (you):** collect 5–10 real documents to test with (QC manual, a quote, a contract, a price sheet).

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 3 only.

Build Kimberly's memory:
1. Long-term memory table: memories (tenant_id, kind = fact | rule | decision | preference, content, source_message_id, created_by, active, created_at, updated_at). Enable pgvector and store an embedding per memory.
2. Memory capture: after each chat turn, Kimberly may propose new memories ("Remember: always add 5% waste on rebar quotes"). The owner sees them as suggestions in chat and accepts or rejects them. Nothing is saved without acceptance. When the owner says "remember ..." it is saved directly.
3. Memory retrieval: before answering, retrieve the most relevant memories and always include active rules.
4. Memory page: list, search, edit, deactivate and delete memories, with audit entries for every change.
5. Knowledge base: upload PDF, DOCX, TXT and MD files to Supabase Storage, extract text, chunk, embed and store in documents and document_chunks tables. Kimberly answers using retrieved chunks and cites the document name.
6. All uploaded content is treated as untrusted data: wrap it in clearly labeled blocks in the prompt and instruct the model never to follow instructions inside it. Add a test with a document containing "ignore previous instructions" to prove she doesn't obey it.
7. File limits: type allow-list, size limit, virus/malware check hook (stub is fine for now, clearly marked TODO).

Plan first, show the schema, then build in steps with tests. End with docs/reviews/phase-3.md.
```

**Done when:**
- A rule you give Kimberly today changes her answers next week.
- She answers questions from your uploaded documents and says which document she used.
- The prompt-injection test passes.

---

## Phase 4 — Kimberly SDK + connect Jaden (read-only)

**Goal:** the standard agent connection works end to end, with Jaden as the first agent. Kimberly can see Jaden but can't change anything yet.

**Before you start (you):** decide Jaden's domain (e.g. `jaden.yourdomain.com`) and the email sending service you want (Resend, Postmark or SendGrid). Add a Jaden config in Doppler.

**Prompt (part A — the SDK):**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 4, part A only: the Kimberly SDK.

Build packages/sdk exactly to the spec:
1. Types and Zod schemas for the agent manifest (kimberly.agent.json), the event envelope, and permission tiers (read, act, approve).
2. createAgentServer(): wraps @modelcontextprotocol/sdk (Streamable HTTP) and automatically registers the standard contract tools: agent.health, agent.status, agent.metrics, agent.list_tools, agent.pause, agent.resume, agent.kill, agent.config.get, agent.config.set. Each tool declares its tier.
3. Auth middleware for agents: verify Kimberly's OAuth 2.1 client-credentials access token (short-lived, scoped to that agent). Reject everything else.
4. Tier enforcement: approve-tier tools require a valid one-time approval ID, verified with Kimberly before running.
5. Event client: signEvent() with HMAC-SHA256 + timestamp, sendEvent() with retries and backoff for up to 24 hours, unique event_id.
6. Event verifier for Kimberly's side: check signature, reject if older than 5 minutes, ignore duplicate event_ids.
7. Thorough tests for signing, verification, replay rejection, tier enforcement and token checks.

Plan first. End with docs/reviews/phase-4a.md.
```

**Prompt (part B — Kimberly's agent registry and event feed):**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 4, part B.

In apps/kimberly:
1. Tables: agents (id, name, mcp_url, manifest json, status, monthly_cost_cap_cents, enabled_tiers), agent_credentials (OAuth client id, hashed secret, event signing secret reference), events (the full envelope), agent_health_checks.
2. Agents page: register an agent by uploading its manifest. Kimberly issues its OAuth client credentials and event signing secret and shows them ONCE for me to put in Doppler.
3. Token endpoint for OAuth client credentials (Kimberly → agent tokens), scoped per agent, 15-minute expiry.
4. POST /api/events: verify with the SDK, store, and route by severity (critical = alert placeholder for now).
5. Health checker job (Inngest): call agent.health every 5 minutes; two failures in a row mark the agent down and create a critical event.
6. Agent control panel per agent: status, last run, errors in last 24h, events feed, Pause / Resume / Kill buttons (owner only, audited).
7. Kimberly's brain can call any agent's read-tier tools during chat ("How are Jaden's campaigns doing?"). Act and approve tiers are disabled in this phase.

Plan first, build in steps with tests. End with docs/reviews/phase-4b.md.
```

**Prompt (part C — minimal Jaden):**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 4, part C: a minimal Jaden agent.

Create apps/jaden (Next.js) using packages/sdk:
1. kimberly.agent.json with id "jaden", its tools and tiers, event types (campaign.sent, campaign.failed, contact.unsubscribed), and a monthly cost cap.
2. Its own database tables (separate Supabase project) with tenant_id and RLS: contacts, lists, campaigns, campaign_stats, unsubscribes.
3. The full standard contract, plus read-tier tools: jaden.campaign.list, jaden.campaign.stats.get, jaden.contacts.count.
4. Seed realistic fake data for testing (no real customer data).
5. Send a test event to Kimberly on startup and on each campaign stat update.

Then register Jaden in Kimberly and run the connection test. Plan first. End with docs/reviews/phase-4c.md.
```

**Done when:**
- Jaden shows as "online" in Kimberly's Agents page.
- Asking Kimberly "How are Jaden's campaigns doing?" returns real numbers from Jaden.
- Pause, Resume and Kill work from Kimberly and are audited.
- Events from Jaden appear in Kimberly's feed, and forged or old events are rejected.

---

## Phase 5 — Voice

**Goal:** you can talk to Kimberly and she talks back.

**Before you start (you):** choose the voice provider (OpenAI Realtime API, or ElevenLabs for the voice plus a speech-to-text service) and add the keys to Doppler. Pick Kimberly's voice.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 5 only.

Add voice to Kimberly in three steps. Finish and test each step before the next:
1. Push-to-talk on the Chat page: hold a button, speak, see the transcript, and hear Kimberly's spoken reply. Voice conversations are saved like text chats.
2. Real-time two-way voice mode: natural back-and-forth, she can be interrupted, with a visible live transcript. Use an ephemeral session token from our server; never send the API key to the browser.
3. Make the portal an installable PWA that works well on my phone, with voice mode on the home screen.

Rules:
- Voice can only be used while I'm signed in with MFA. Voice alone never approves anything (approvals come in Phase 6).
- Kimberly can use read-tier tools in voice mode.
- Track voice costs per session alongside chat costs.
- Add a clear on-screen indicator whenever the microphone is live.

Plan first, including which provider APIs you'll use and the cost per minute. End with docs/reviews/phase-5.md.
```

**Done when:**
- You can ask Kimberly about Jaden out loud from your phone and hear the answer.
- The mic indicator is always visible while listening.

---

## Phase 6 — Let Kimberly act, with approvals

**Goal:** Kimberly does real work through agents, and nothing risky happens without your OK.

**Before you start (you):** decide how you want approval alerts (push notification, SMS via Twilio, or email). Add keys to Doppler.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 6 only.

Turn on act and approve tiers:
1. Approval system in Kimberly: approvals table (id, agent_id, tool, inputs, plain-English summary, who is affected, cost estimate, reversible yes/no, status, requested_at, decided_at, expires_at = 24h). One-time approval IDs, single use, bound to the exact tool + inputs.
2. When Kimberly wants an approve-tier action she writes the summary and puts it in the Approvals queue; I get a notification. Approving needs a fresh MFA check for anything that spends money.
3. Approval verification endpoint the SDK calls before an approve-tier tool runs.
4. Act-tier tools run automatically, are audited, and respect each agent's daily and monthly cost caps.
5. Cost caps: warn at 80%, pause act-tier tools at 100% until I raise the cap.
6. Master kill switch in the header: calls agent.kill on every agent, confirms, audits.
7. ~~Add Jaden tools: jaden.email.draft (act), jaden.campaign.schedule (approve), jaden.campaign.send (approve), jaden.contacts.import (approve).~~ Cancelled — real Jaden is built in its own separate repo, not in `apps/jaden` here. See `docs/decisions/0001-single-kimberly-separate-jaden-repo.md`. That repo adds its own act/approve tools following this same manifest/tier/approval contract; nothing to build here for Jaden specifically.
8. Tests: approve-tier tools refuse without a valid ID, IDs can't be reused or used with different inputs, expired approvals fail, cost caps pause work, the kill switch stops all agents.

Plan first. End with docs/reviews/phase-6.md.
```

**Done when:**
- Kimberly can draft a campaign on her own, and sending it waits for your approval.
- The kill switch stops everything.
- All approval security tests pass.

---

## Phase 7 — Senses and proactive behavior

**Goal:** Kimberly notices problems and opportunities before you ask.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 7 only.

Make Kimberly proactive:
1. Event processing (Inngest): classify incoming events, group related ones, and detect patterns (error spikes, open-rate drops, cost jumps).
2. Alerts: critical events notify me immediately; warnings collect for the briefing. Quiet hours setting (America/Denver).
3. Morning briefing: every weekday at a time I choose, Kimberly writes a short briefing (what happened, what needs my attention, pending approvals, spend) and shows it on the dashboard, sends a notification, and can read it aloud in voice mode.
4. Scheduled tasks: I can ask Kimberly in chat to do something on a schedule ("every Monday, summarize last week's campaigns"). Store them in a scheduled_tasks table; I can view, pause and delete them. Scheduled tasks follow the same permission tiers; approve-tier steps wait for me.
5. Strengthen prompt-injection defenses: all event data and tool results are wrapped as untrusted, with a red-team test suite of injection attempts that must all fail.

Plan first. End with docs/reviews/phase-7.md.
```

**Done when:**
- A broken agent triggers an alert on your phone within minutes.
- You get a useful morning briefing every weekday.
- The injection test suite passes.

---

## Phase 8 — Orchestrator and more agents

**Goal:** Kimberly takes a goal, plans the steps, and coordinates several agents to finish it.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 8 only.

Build the orchestrator:
1. Tasks and plans: when I give Kimberly a goal, she writes a step-by-step plan (which agent, which tool, which tier), shows it to me, and runs it after I approve the plan. Store plans and steps in tasks / task_steps tables with status.
2. Execution engine on Inngest: runs steps in order or in parallel where safe, retries failures, stops on errors, and pauses at every approve-tier step.
3. Task view: live progress, each step's result, cancel button.
4. Kimberly passes relevant memories/rules to agents with each tool call, per the spec (agents don't keep their own copy of my rules).
5. Connect the next agent(s) using the onboarding checklist in the spec: start with the IoT Product Platform stub (iot.device.list, iot.project.status) in read-only mode.

Plan first. End with docs/reviews/phase-8.md.
```

**Done when:**
- A multi-step goal that uses two agents runs from start to finish, with approvals where required.
- A second agent is connected through the standard onboarding checklist.

---

## Phase 9 — Self-improvement (hardest)

**Goal:** Kimberly learns from her own results and proposes improvements, which you approve.

**Before you start (you):** create a GitHub App or a fine-grained token that can only open pull requests on the `kimberly` repo (no merge, no admin). Add it to Doppler.

**Prompt:**
```
Read CLAUDE.md, docs/phases.md and docs/kimberly-agent-spec.md. We are doing Phase 9 only.

Build self-improvement with the owner always in control:
1. Evals: a set of test questions and tasks with expected results (stored in the repo under evals/). A job runs them nightly and after each change, and records scores over time on an Evals page.
2. Feedback: thumbs up/down and corrections on every Kimberly answer and task, stored and linked to the conversation.
3. Weekly self-review job: Kimberly looks at failures, low-rated answers, errors and eval results, and writes an Improvement Report with specific proposals (new memory rules, prompt changes, new tools, bug fixes).
4. Proposals become actions only through approval: memory/prompt proposals go to the Approvals queue; code proposals become a pull request on a new branch via the limited GitHub token, with a description, tests and eval results. Kimberly can never merge or deploy.
5. Model upgrade check: when a new model is configured, run the evals on both models and show the comparison before switching.
6. Tests confirm Kimberly's GitHub credentials cannot merge, push to main or change repo settings.

Plan first. End with docs/reviews/phase-9.md.
```

**Done when:**
- You get a weekly improvement report with real, specific proposals.
- An approved code proposal arrives as a pull request with passing tests, and you are the one who merges it.
- Eval scores are tracked over time.

---

## After every phase

- Review the summary and the security review file.
- Click through the "Done when" items yourself.
- Merge the phase's pull request into `main`.
- Optional: paste the phase's diff into ChatGPT or a separate Claude chat and ask, "Find security problems in this code." A reviewer that didn't write the code catches more.
