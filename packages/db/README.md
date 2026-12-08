# packages/db

Drizzle schema (`tenants`, `roles`, `users`, `audit_log`), migrations, RLS policies, and the database client.

## Local use

Drizzle-kit and the migration/seed scripts read `DIRECT_URL` (and `DATABASE_URL` for the RLS test) from
the environment. With Doppler set up:

```powershell
doppler run -- pnpm db:generate   # after changing schema.ts
doppler run -- pnpm db:migrate    # apply pending migrations
doppler run -- pnpm db:seed       # make OWNER_CLERK_USER_ID / OWNER_EMAIL the tenant owner
```

Without Doppler, put `DIRECT_URL` in a local `.env` in this folder (gitignored).

## Multi-tenancy and RLS

Kimberly authenticates with Clerk, not Supabase Auth, so RLS policies can't use Supabase's usual
`auth.uid()`. Instead every tenant-scoped table's policy reads a Postgres session variable,
`app.current_tenant_id`, set via `SET LOCAL` at the start of each request (see `withTenant()` in
`client.ts`). With no tenant set, every tenant-scoped query returns zero rows — deny by default.

The app connects as `kimberly_app`, a least-privilege role created in migration `0001` — never as the
Postgres superuser used for migrations. `kimberly_app` has no UPDATE/DELETE grant on `audit_log`, and a
trigger rejects any UPDATE/DELETE on that table regardless of role, so the append-only guarantee holds
even over a direct superuser connection.

## Tests

`src/schema.test.ts` exercises the RLS policies and the append-only trigger against a real Postgres
database. They're gated on `DIRECT_URL` / `DATABASE_URL` being set and skip cleanly without them (e.g. in
CI until a dev DB credential is wired up there — see `docs/reviews/phase-1.md`). Run them locally with
`doppler run --config dev -- pnpm --filter @kimberly/db test`.
