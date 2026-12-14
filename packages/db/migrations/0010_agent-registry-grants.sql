-- Least-privilege grants for the Phase 4b agent registry tables.
-- agent_credentials and events/agent_health_checks get no update/delete grant:
-- a credential is issued once at registration (never rotated in this phase,
-- and registration itself refuses to re-register an existing agent_id), and
-- events/health-check rows are an append-only history, same pattern as
-- audit_log and messages.
grant select, insert, update on agents to kimberly_app;
revoke delete on agents from kimberly_app;

grant select, insert on agent_credentials to kimberly_app;
revoke update, delete on agent_credentials from kimberly_app;

grant select, insert on events to kimberly_app;
revoke update, delete on events from kimberly_app;

grant select, insert on agent_health_checks to kimberly_app;
revoke update, delete on agent_health_checks from kimberly_app;
