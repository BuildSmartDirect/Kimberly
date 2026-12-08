# Kimberly

Central AI brain and admin portal for all of the owner's AI website agents (e.g. **Jaden**, the email campaign agent, and the IoT Product Platform). Every agent connects to Kimberly in one standard way, reports to her, and only takes actions that Kimberly or the owner authorize.

See [`CLAUDE.md`](./CLAUDE.md) for the tech stack, security rules, and how to work in this repo. See [`docs/phases.md`](./docs/phases.md) for the build plan, worked one phase at a time. The integration contract lives at [`docs/kimberly-agent-spec.md`](./docs/kimberly-agent-spec.md).

## Status

Phase 0 (foundation) complete. Phase 1 (secure admin shell) in progress: Clerk sign-in with MFA, Postgres
RLS + an append-only audit log, a protected dashboard, and an Audit Log page. See
[`docs/reviews/phase-1.md`](./docs/reviews/phase-1.md) for what's done and what's still open.

## Setup

Prerequisites: Node.js 20+, pnpm.

```powershell
pnpm install
```

### Environment variables

Copy [`.env.example`](./.env.example) and fill in real values — never commit a file with real secrets.

This project manages secrets with [Doppler](https://www.doppler.com/). Once you have a Doppler project named `kimberly` with `dev` / `stg` / `prd` configs:

```powershell
doppler setup --project kimberly --config dev
doppler run -- pnpm dev
```

Without Doppler, copy `.env.example` to `.env.local` in `apps/kimberly` and fill in values by hand for local development.

### Commands

See the [Commands section of `CLAUDE.md`](./CLAUDE.md#commands) for the full list (`pnpm dev`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, etc).

### Deploying (Vercel)

1. Import this GitHub repo into Vercel as a new project.
2. Set the project's **Root Directory** to `apps/kimberly`.
3. Framework preset: Next.js (auto-detected). Build command and install command can stay at Vercel's Next.js defaults — Vercel runs them from `apps/kimberly`, and pnpm/Turborepo resolve the workspace automatically.
4. Add the environment variables from `.env.example` (at minimum `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` for production) in the Vercel project's Environment Variables settings, or connect Doppler's Vercel integration to sync them automatically.
5. Deploy. Confirm `/api/health` on the deployed URL returns `{ "status": "ok", ... }`.
