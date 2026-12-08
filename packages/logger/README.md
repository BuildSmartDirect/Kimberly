# packages/logger

`writeAudit()` plus structured app logging.

- `writeAudit(db, entry)` — inserts one row into the append-only `audit_log` table, wrapped in
  `withTenant()` so the insert carries the right `app.current_tenant_id` for RLS. `entry.inputsSummary`
  must already be a small, caller-sanitized object — never a raw request body.
- `createLogger(name)` — a [pino](https://getpino.io) structured logger with a redact list for common
  secret-shaped keys (`password`, `secret`, `token`, `apiKey`, `authorization`, `cookie`) as a
  defense-in-depth backstop. This is separate from the audit log: use it for operational/debug logging,
  never as a substitute for `writeAudit()`.
