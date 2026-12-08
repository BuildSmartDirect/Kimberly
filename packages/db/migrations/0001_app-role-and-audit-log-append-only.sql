-- Least-privilege runtime role. The app connects as this role (never as the
-- Postgres superuser), so RLS policies and the grants below actually apply.
-- Password is set out-of-band by scripts/set-app-role-password.ts, never in a migration.
do $$
begin
  if not exists (select from pg_roles where rolname = 'kimberly_app') then
    create role kimberly_app login;
  end if;
end
$$;

grant usage on schema public to kimberly_app;

grant select, insert, update on tenants to kimberly_app;
grant select, insert, update on users to kimberly_app;
grant select on roles to kimberly_app;

-- audit_log is append-only: insert and select only, no update or delete grant.
grant select, insert on audit_log to kimberly_app;
revoke update, delete on audit_log from kimberly_app;
revoke all on audit_log from public;

-- Defense-in-depth: a trigger rejects UPDATE/DELETE regardless of which role
-- issues the statement (grants alone wouldn't stop a direct superuser connection).
create or replace function reject_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_log is append-only: % is not allowed', tg_op;
end;
$$;

drop trigger if exists audit_log_append_only on audit_log;
create trigger audit_log_append_only
  before update or delete on audit_log
  for each row
  execute function reject_audit_log_mutation();
