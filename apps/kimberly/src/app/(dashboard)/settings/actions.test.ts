import { auditLog, ownerProfile, tenants } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  userRow: undefined as Row | undefined,
  tenantRow: undefined as Row | undefined,
  ownerProfileRow: undefined as Row | undefined,
  updates: [] as Array<{ table: unknown; values: unknown }>,
  inserts: [] as Array<{ table: unknown; values: unknown }>,
}));

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

  function thenable<T>(value: T, extra: Record<string, unknown> = {}) {
    const promise = Promise.resolve(value);
    return Object.assign(promise, extra);
  }

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () =>
            Promise.resolve(
              table === schema.users
                ? state.userRow
                  ? [state.userRow]
                  : []
                : table === schema.ownerProfile
                  ? state.ownerProfileRow
                    ? [state.ownerProfileRow]
                    : []
                  : state.tenantRow
                    ? [state.tenantRow]
                    : [],
            ),
        }),
      }),
    }),
    update: (table: unknown) => ({
      set: (values: unknown) => ({
        where: () => {
          state.updates.push({ table, values });
          return Promise.resolve();
        },
      }),
    }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: () => Promise.resolve(),
        select: () => ({
          from: (table: unknown) => ({
            where: () => ({
              limit: () =>
                Promise.resolve(
                  table === schema.ownerProfile && state.ownerProfileRow ? [state.ownerProfileRow] : [],
                ),
            }),
          }),
        }),
        insert: (table: unknown) => ({
          values: (values: unknown) => {
            state.inserts.push({ table, values });
            return thenable(undefined, {
              onConflictDoNothing: () => thenable(undefined),
              onConflictDoUpdate: () => thenable(undefined),
              returning: () => thenable([values]),
            });
          },
        }),
      };
      return fn(tx);
    },
  };

  return { db };
});

const { renameTenantAction, updateOwnerProfileAction, updateModelAction } = await import("./actions");

const OWNER_ROW: Row = { id: "user-1", tenantId: "tenant-1", clerkUserId: "clerk-owner", email: "owner@x.com", role: "owner" };
const READ_ONLY_ROW: Row = {
  id: "user-2",
  tenantId: "tenant-1",
  clerkUserId: "clerk-read-only",
  email: "read-only@x.com",
  role: "read_only",
};
const TENANT_ROW: Row = { id: "tenant-1", name: "Build Smart Direct", slug: "build-smart-direct" };

beforeEach(() => {
  authMock.mockReset();
  state.userRow = undefined;
  state.tenantRow = undefined;
  state.ownerProfileRow = undefined;
  state.updates = [];
  state.inserts = [];
});

describe("renameTenantAction", () => {
  it("owner can rename the tenant and an audit entry is written", async () => {
    state.userRow = OWNER_ROW;
    state.tenantRow = TENANT_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", "New Name");
    const result = await renameTenantAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.table).toBe(tenants);
    expect(state.updates[0]?.values).toEqual({ name: "New Name" });
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]?.table).toBe(auditLog);
    expect(state.inserts[0]?.values).toMatchObject({ action: "tenant.rename", result: "success" });
  });

  it("read_only cannot rename the tenant", async () => {
    state.userRow = READ_ONLY_ROW;
    state.tenantRow = TENANT_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", "Hijacked Name");
    const result = await renameTenantAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.updates).toHaveLength(0);
    expect(state.inserts).toHaveLength(0);
  });

  it("an unauthenticated request cannot rename the tenant", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    const formData = new FormData();
    formData.set("name", "Hijacked Name");
    const result = await renameTenantAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.updates).toHaveLength(0);
  });
});

describe("updateOwnerProfileAction", () => {
  it("owner can save the profile and an audit entry is written", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("content", "Build Smart Direct sells rebar.");
    const result = await updateOwnerProfileAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.inserts).toHaveLength(2);
    expect(state.inserts[0]?.table).toBe(ownerProfile);
    expect(state.inserts[1]?.table).toBe(auditLog);
    expect(state.inserts[1]?.values).toMatchObject({
      action: "settings.update",
      target: "settings:owner_profile",
      result: "success",
    });
  });

  it("read_only cannot save the profile", async () => {
    state.userRow = READ_ONLY_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("content", "Hijacked profile");
    const result = await updateOwnerProfileAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.inserts).toHaveLength(0);
  });

  it("an unauthenticated request cannot save the profile", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    const formData = new FormData();
    formData.set("content", "Hijacked profile");
    const result = await updateOwnerProfileAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.inserts).toHaveLength(0);
  });
});

describe("updateModelAction", () => {
  it("owner can change the model and an audit entry records the change", async () => {
    state.userRow = OWNER_ROW;
    state.ownerProfileRow = { tenantId: "tenant-1", content: "", selectedModel: "claude-haiku-5-5" };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("model", "claude-opus-5-5");
    const result = await updateModelAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.inserts).toHaveLength(2);
    expect(state.inserts[1]?.values).toMatchObject({
      action: "settings.update",
      target: "settings:ai_model",
      inputsSummary: { from: "claude-haiku-5-5", to: "claude-opus-5-5" },
      result: "success",
    });
  });

  it("rejects a model id that isn't in the allowed list", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("model", "not-a-real-model");
    const result = await updateModelAction(formData);

    expect(result).toEqual({ ok: false, error: "Choose a valid model." });
    expect(state.inserts).toHaveLength(0);
  });

  it("read_only cannot change the model", async () => {
    state.userRow = READ_ONLY_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("model", "claude-opus-5-5");
    const result = await updateModelAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.inserts).toHaveLength(0);
  });
});
