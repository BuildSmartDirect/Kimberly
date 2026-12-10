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
          limit: () => Promise.resolve(table === schema.users && state.userRow ? [state.userRow] : []),
        }),
      }),
    }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: () => Promise.resolve(),
        select: () => ({
          from: (table: unknown) => ({
            where: () => ({
              limit: () => {
                if (table === schema.users) return Promise.resolve(state.userRow ? [state.userRow] : []);
                if (table === schema.ownerProfile) {
                  return Promise.resolve(state.ownerProfileRow ? [state.ownerProfileRow] : []);
                }
                if (table === schema.tenants) return Promise.resolve(state.tenantRow ? [state.tenantRow] : []);
                return Promise.resolve([]);
              },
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
        update: (table: unknown) => ({
          set: (values: unknown) => ({
            where: () => {
              state.updates.push({ table, values });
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

const { updateBusinessInfoAction, updateModelAction } = await import("./actions");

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

describe("updateBusinessInfoAction", () => {
  it("owner can change both fields and an audit entry is written for each", async () => {
    state.userRow = OWNER_ROW;
    state.tenantRow = TENANT_ROW;
    state.ownerProfileRow = { tenantId: "tenant-1", content: "old content", selectedModel: null };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", "New Name");
    formData.set("content", "Build Smart Direct sells rebar.");
    const result = await updateBusinessInfoAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.table).toBe(tenants);
    expect(state.updates[0]?.values).toEqual({ name: "New Name" });
    expect(state.inserts).toHaveLength(3);
    expect(state.inserts[0]?.table).toBe(ownerProfile);
    expect(state.inserts[1]?.table).toBe(auditLog);
    expect(state.inserts[1]?.values).toMatchObject({ action: "tenant.rename", result: "success" });
    expect(state.inserts[2]?.table).toBe(auditLog);
    expect(state.inserts[2]?.values).toMatchObject({ action: "settings.update", target: "settings:owner_profile" });
  });

  it("only logs the field that actually changed", async () => {
    state.userRow = OWNER_ROW;
    state.tenantRow = TENANT_ROW;
    state.ownerProfileRow = { tenantId: "tenant-1", content: "same content", selectedModel: null };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", TENANT_ROW.name as string);
    formData.set("content", "same content");
    const result = await updateBusinessInfoAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.updates).toHaveLength(0);
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]?.table).toBe(ownerProfile);
  });

  it("read_only cannot save business info", async () => {
    state.userRow = READ_ONLY_ROW;
    state.tenantRow = TENANT_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", "Hijacked Name");
    formData.set("content", "Hijacked profile");
    const result = await updateBusinessInfoAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.updates).toHaveLength(0);
    expect(state.inserts).toHaveLength(0);
  });

  it("an unauthenticated request cannot save business info", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    const formData = new FormData();
    formData.set("name", "Hijacked Name");
    formData.set("content", "Hijacked profile");
    const result = await updateBusinessInfoAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(state.updates).toHaveLength(0);
    expect(state.inserts).toHaveLength(0);
  });

  it("rejects an empty tenant name", async () => {
    state.userRow = OWNER_ROW;
    state.tenantRow = TENANT_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("name", "");
    formData.set("content", "some content");
    const result = await updateBusinessInfoAction(formData);

    expect(result).toEqual({ ok: false, error: "Enter a valid tenant name and profile text." });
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
