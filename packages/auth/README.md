# packages/auth

Role lookup and permission checks, used by every server action, route, and MCP tool in `apps/kimberly`.

Framework-agnostic by design: this package never imports Clerk's SDK directly. The app calls Clerk's
`auth()` itself and passes the plain `userId` / `sessionClaims` in, which keeps `requireRole()` and the
MFA check testable without a real Clerk session.

- `requireRole(db, clerkUserId, allowed)` — looks up the user's row by Clerk user id, throws
  `UnauthenticatedError` with no session or no matching row, `ForbiddenError` when the role isn't in
  `allowed`. Deny by default.
- `requireOwner(db, clerkUserId)` — shorthand for owner-only actions (settings changes, approvals).
- `requireVerifiedSecondFactor(sessionClaims)` — defense-in-depth on top of Clerk's dashboard-level
  "require MFA" setting: throws `MfaRequiredError` unless Clerk's session claims show a second factor
  was verified this session (`sessionClaims.fva[1] >= 0`).
