import { Secret, TOTP } from "otpauth";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  userRow: undefined as Row | undefined,
  mfaRow: undefined as Row | undefined,
  auditInserts: [] as Row[],
  cookieSets: [] as Array<{ name: string; value: string }>,
}));

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));

vi.mock("@/lib/env", () => ({
  env: { MFA_SECRET_ENCRYPTION_KEY: "a".repeat(64), MFA_STEP_UP_SECRET: "b".repeat(64) },
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      set: (name: string, value: string) => state.cookieSets.push({ name, value }),
    }),
}));

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

  function thenable<T>(value: T, extra: Record<string, unknown> = {}) {
    return Object.assign(Promise.resolve(value), extra);
  }

  const db = {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: () => Promise.resolve(),
        select: () => ({
          from: (table: unknown) => ({
            where: () => ({
              limit: () => {
                if (table === schema.users) return Promise.resolve(state.userRow ? [state.userRow] : []);
                if (table === schema.mfaCredentials) return Promise.resolve(state.mfaRow ? [state.mfaRow] : []);
                return Promise.resolve([]);
              },
            }),
          }),
        }),
        insert: (table: unknown) => ({
          values: (values: Row) => {
            if (table === schema.mfaCredentials) {
              if (!state.mfaRow) {
                state.mfaRow = {
                  id: "mfa-1",
                  failedAttempts: 0,
                  lockedUntil: null,
                  enabledAt: null,
                  recoveryCodesHashed: [],
                  ...values,
                };
              }
            }
            if (table === schema.auditLog) state.auditInserts.push(values);
            return thenable(undefined, { onConflictDoNothing: () => thenable(undefined) });
          },
        }),
        update: (table: unknown) => ({
          set: (values: Row) => ({
            where: () => {
              if (table === schema.mfaCredentials && state.mfaRow) {
                state.mfaRow = { ...state.mfaRow, ...values };
              }
              return Promise.resolve();
            },
          }),
        }),
      };
      return fn(tx);
    },
  };

  return { db };
});

const { enrollMfaAction, confirmMfaEnrollmentAction, verifyTotpStepUpAction, verifyRecoveryCodeAction } =
  await import("./actions");

const OWNER_ROW: Row = {
  id: "user-1",
  tenantId: "tenant-1",
  clerkUserId: "clerk-owner",
  email: "owner@x.com",
  role: "owner",
};
const STAFF_ROW: Row = { ...OWNER_ROW, id: "user-2", clerkUserId: "clerk-staff", role: "staff" };

function codeFor(secretBase32: string): string {
  return new TOTP({ secret: Secret.fromBase32(secretBase32) }).generate();
}

function formWithCode(code: string): FormData {
  const formData = new FormData();
  formData.set("code", code);
  return formData;
}

beforeEach(() => {
  authMock.mockReset();
  authMock.mockResolvedValue({ userId: "clerk-owner", sessionId: "sess_1" });
  state.userRow = OWNER_ROW;
  state.mfaRow = undefined;
  state.auditInserts = [];
  state.cookieSets = [];
});

describe("enrollMfaAction", () => {
  it("creates a pending credential row and returns a usable otpauth URI", async () => {
    const result = await enrollMfaAction();
    expect(result.otpauthUri).toContain("Kimberly");
    expect(state.mfaRow).toMatchObject({ enabledAt: null });
  });

  it("is idempotent — a second call reuses the same secret", async () => {
    const first = await enrollMfaAction();
    const second = await enrollMfaAction();
    expect(second.secretBase32).toBe(first.secretBase32);
  });

  it("throws for a role MFA doesn't apply to", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionId: "sess_1" });
    await expect(enrollMfaAction()).rejects.toThrow();
  });
});

describe("confirmMfaEnrollmentAction", () => {
  it("enables MFA, returns recovery codes, writes an audit entry, and sets the step-up cookie", async () => {
    const { secretBase32 } = await enrollMfaAction();

    const result = await confirmMfaEnrollmentAction(formWithCode(codeFor(secretBase32)));

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.recoveryCodes).toHaveLength(10);
    expect(state.mfaRow?.enabledAt).toBeInstanceOf(Date);
    expect(state.auditInserts).toContainEqual(expect.objectContaining({ action: "mfa.enabled" }));
    expect(state.cookieSets).toHaveLength(1);
    expect(state.cookieSets[0]?.name).toBe("kimberly_mfa_stepup");
  });

  it("rejects a wrong code and increments failedAttempts", async () => {
    await enrollMfaAction();

    const result = await confirmMfaEnrollmentAction(formWithCode("000000"));

    expect(result).toEqual({ ok: false, error: "That code didn't match. Try again." });
    expect(state.mfaRow?.failedAttempts).toBe(1);
    expect(state.mfaRow?.enabledAt).toBeNull();
  });

  it("locks out after 5 failed attempts", async () => {
    const { secretBase32 } = await enrollMfaAction();
    for (let i = 0; i < 5; i++) {
      await confirmMfaEnrollmentAction(formWithCode("000000"));
    }
    expect(state.mfaRow?.lockedUntil).toBeInstanceOf(Date);

    const result = await confirmMfaEnrollmentAction(formWithCode(codeFor(secretBase32)));
    expect(result).toEqual({ ok: false, error: "Too many attempts. Try again later." });
  });

  it("refuses a non-owner/admin role", async () => {
    state.userRow = STAFF_ROW;
    authMock.mockResolvedValue({ userId: "clerk-staff", sessionId: "sess_1" });

    const result = await confirmMfaEnrollmentAction(formWithCode("123456"));
    expect(result).toEqual({ ok: false, error: "Not permitted." });
  });
});

describe("verifyTotpStepUpAction", () => {
  async function enableMfa() {
    const { secretBase32 } = await enrollMfaAction();
    await confirmMfaEnrollmentAction(formWithCode(codeFor(secretBase32)));
    state.cookieSets = [];
    return secretBase32;
  }

  it("verifies a correct code and sets the step-up cookie", async () => {
    const secretBase32 = await enableMfa();

    const result = await verifyTotpStepUpAction(formWithCode(codeFor(secretBase32)));

    expect(result).toEqual({ ok: true });
    expect(state.cookieSets).toHaveLength(1);
    expect(state.auditInserts).toContainEqual(expect.objectContaining({ action: "mfa.step_up_verified" }));
  });

  it("rejects a wrong code", async () => {
    await enableMfa();

    const result = await verifyTotpStepUpAction(formWithCode("000000"));

    expect(result).toEqual({ ok: false, error: "That code didn't match. Try again." });
    expect(state.cookieSets).toHaveLength(0);
  });

  it("errors when MFA isn't set up yet", async () => {
    const result = await verifyTotpStepUpAction(formWithCode("123456"));
    expect(result).toEqual({ ok: false, error: "MFA isn't set up yet." });
  });
});

describe("verifyRecoveryCodeAction", () => {
  async function enableMfa(): Promise<string[]> {
    const { secretBase32 } = await enrollMfaAction();
    const confirmed = await confirmMfaEnrollmentAction(formWithCode(codeFor(secretBase32)));
    state.cookieSets = [];
    if (!confirmed.ok) throw new Error("setup failed");
    return confirmed.recoveryCodes;
  }

  it("accepts a valid recovery code once and rejects it on reuse", async () => {
    const [code] = await enableMfa();

    const first = await verifyRecoveryCodeAction(formWithCode(code!));
    expect(first).toEqual({ ok: true });
    expect(state.mfaRow?.recoveryCodesHashed).toHaveLength(9);

    const second = await verifyRecoveryCodeAction(formWithCode(code!));
    expect(second).toEqual({ ok: false, error: "That recovery code didn't match." });
  });

  it("rejects an unknown recovery code", async () => {
    await enableMfa();

    const result = await verifyRecoveryCodeAction(formWithCode("ZZZZZ-ZZZZZ"));
    expect(result).toEqual({ ok: false, error: "That recovery code didn't match." });
  });
});
