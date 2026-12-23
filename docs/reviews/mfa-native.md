# Security review — Kimberly-native Google Authenticator (TOTP) MFA

Ad-hoc hardening work, not a numbered phase from `docs/phases.md` (branch `kimberly-native-mfa`, PR #30).
Scope: `packages/auth` (TOTP, AES-256-GCM secret encryption, HMAC-signed step-up cookie, role/MFA
predicates), `packages/db` (`mfa_credentials` table + RLS), `apps/kimberly` (`/mfa-setup` enrollment and
step-up UI, server actions, wiring into `auth-context.ts` and the chat route), plus the CI/CodeQL fixes
needed to land it.

## Why this exists

Clerk's native MFA requires a paid Pro plan in production, which would have blocked the
`kimberly.buildsmartdirect.com` custom-domain cutover. Rather than pay for Clerk Pro or drop the MFA
requirement, Kimberly enforces its own TOTP second factor, required fresh on every new Clerk session for
`owner`/`admin` — matching `CLAUDE.md`'s wording exactly. `staff`/`read_only` continue to sign in through
Clerk alone, unaffected (`roleRequiresMfa()` gates this everywhere it's checked:
`auth-context.ts`, the chat route, `/mfa-setup` itself).

## What's right

- **Secrets never stored in plaintext.** The TOTP secret is AES-256-GCM encrypted at rest
  (`secret-encryption.ts`) with a random 12-byte IV per encryption and an authenticated tag verified on
  decrypt — tampering with the ciphertext throws rather than silently decrypting garbage. `MFA_SECRET_ENCRYPTION_KEY`
  is a separate key from `AGENT_CREDENTIAL_ENCRYPTION_KEY`, so compromising one secret class doesn't unlock
  the other, even though both now share the same reviewed encrypt/decrypt implementation instead of two
  copies of hand-rolled crypto.
- **Recovery codes are hashed, not stored raw**, with plain SHA-256 (`hashRecoveryCode`). This is correct
  for this use case even though SHA-256 is usually wrong for secrets: recovery codes are generated with
  ~50 bits of entropy (10 chars from a 32-symbol alphabet, `randomInt`-backed), not user-chosen low-entropy
  passwords, so a slow KDF buys nothing an attacker with the hash doesn't already face from the keyspace
  itself. Consumption is single-use, confirmed by `findMatchingRecoveryCode` + filtering the matched index
  out of storage, tested in `actions.test.ts`.
- **The step-up cookie is bound to the exact Clerk session id**, not just "signed in" (`step-up-cookie.ts`).
  A brand-new sign-in is a new session id, so it always requires a fresh code — this is what makes the
  requirement "every login" rather than "every browser visit," per the owner's explicit requirement. The
  cookie is httpOnly, `secure`, `sameSite: lax`, capped at 12 hours even within one long-lived Clerk
  session, and verified with `timingSafeEqual` (not `===`) against the HMAC signature.
- **CodeQL's `js/insufficient-password-hash` flag on the HMAC signing key in `step-up-cookie.ts` is a
  genuine false positive**, not a real gap: that line HMAC-signs a cookie with a random 256-bit key, which
  is the correct primitive for message authentication — a slow KDF would be the wrong tool here, not a
  safer one. Confirmed dismissed via the code-scanning API (alert #2) after inline suppression comments
  didn't take effect on this repo's default-setup CodeQL check.
- **Deny-by-default, consistently.** Every server action (`enrollMfaAction`, `confirmMfaEnrollmentAction`,
  `verifyTotpStepUpAction`, `verifyRecoveryCodeAction`) calls `requireMfaEligibleActor()` first, which both
  checks the role via `requireRole(db, userId, ["owner", "admin"])` (deny-by-default on an invalid/missing
  Clerk user) and defensively re-checks `roleRequiresMfa()` even though `requireRole`'s allow-list already
  restricts to those roles — kept explicit in case that allow-list ever changes.
- **Audit logging is wired in** for every state-changing outcome that matters: `mfa.enabled`,
  `mfa.step_up_verified`, `mfa.recovery_code_used` (with `remainingRecoveryCodes` count, not the code
  itself, in `inputsSummary`) all write through `writeAudit()` to the append-only audit log.
- **RLS matches the existing pattern exactly.** `mfa_credentials` has `tenant_id`, RLS enabled, and a
  policy scoped to `app.current_tenant_id` via `withTenant()` — the same shape as every other tenant table,
  not a new pattern to review independently. (Verified in the prior session via `get_advisors`.)
- **Lockout exists and is tested** (`actions.test.ts`): 5 wrong attempts (TOTP or recovery code — they
  share the same `failedAttempts`/`lockedUntil` columns) locks the row for 15 minutes; a correct
  verification resets the counter.
- **Fallback, not a rip-and-replace.** `hasVerifiedSecondFactor()` checks Kimberly's own step-up cookie OR
  Clerk's native `fva` claim — if the owner upgrades to Clerk Pro and turns on native MFA later, nothing
  here needs to change or get removed.

## Lower-severity, worth hardening later (not blocking)

- **The lockout counter isn't atomic.** `confirmMfaEnrollmentAction`/`verifyTotpStepUpAction`/
  `verifyRecoveryCodeAction` each do a plain read-then-conditional-write of `failedAttempts` rather than an
  atomic `UPDATE ... SET failed_attempts = failed_attempts + 1 WHERE ...` or row-level lock. A scripted
  parallel brute-force (many concurrent requests before the first write lands) could get a handful of extra
  guesses in past the nominal 5-attempt cap before lockout takes effect. Real-world risk is low — TOTP has
  a ~1,000,000-code keyspace with only ~3 valid codes live at once given the 1-step drift window, and
  recovery codes carry ~50 bits of entropy — but worth tightening to an atomic update if this ever becomes
  a concern (e.g. if attempts need to be provably bounded for a compliance audit).
- **No independent rate limit (IP- or request-based) on these actions**, unlike the chat route's
  `checkChatRateLimit`. The DB-stored attempt counter is the only throttle. Low risk given the point above,
  but the same `rate-limit.ts` pattern used elsewhere in this app could be layered on for defense in depth.
- **Enrollment secret is shown in the page response (QR + manual key) every time `/mfa-setup` renders
  before enrollment completes.** This is inherent to how TOTP enrollment works (the user must see the
  secret once) and is access-controlled the same as everything else in this flow, but worth remembering
  that secret briefly transits a server-rendered page rather than, say, a one-time reveal endpoint.

## What I could not verify in this session

Live browser verification of the enroll → step-up → lockout → recovery-code flow wasn't completed. Two
tools available to this session made it impractical to exercise safely: Clerk's test-session helper
issues a session JWT with both auth factors already marked verified (`fva: [99999, 99999]`) regardless of
the target user, which bypasses Kimberly's own step-up check entirely; and the only real owner account has
legacy native Clerk MFA enrolled from earlier testing, which `CLAUDE.md` forbids disabling as a workaround.
Creating a second test identity with a role via a direct database write was also correctly blocked by the
auto-mode classifier as bypassing the app's own authorization/audit path. In place of a live walkthrough,
the full automated suite was run and passes (294/294), including 12 dedicated tests in
`apps/kimberly/src/app/mfa-setup/actions.test.ts` plus `totp.test.ts`, `step-up-cookie.test.ts`, and
`mfa.test.ts`, covering exactly the behaviors above: invalid-code rejection, single-use recovery codes,
lockout after repeated failures, and role restriction. The owner reviewed this gap and accepted the
automated coverage as sufficient for now; a live walkthrough (e.g. with a dedicated Clerk dashboard-created
test user that has a password and no native MFA) remains a good idea before relying on this in production
with real owner accounts beyond the current one.

## Carried forward

- If Clerk Pro is ever purchased and native MFA turned on, `hasVerifiedSecondFactor()`'s fallback means no
  code change is required here — but it would be worth re-testing that Clerk's native challenge and
  Kimberly's own step-up don't end up double-prompting the user on the same sign-in.
- Consider the atomic-lockout-counter and independent-rate-limit items above if this flow is ever exposed
  to more than a single owner account, or audited for a compliance requirement that needs provably bounded
  attempt counts.
