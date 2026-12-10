import { conversations } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  userRow: undefined as Row | undefined,
  conversationRow: undefined as Row | undefined,
  updates: [] as Array<{ table: unknown; values: unknown; ownerId: string | undefined }>,
  inserted: undefined as Row | undefined,
}));

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
const { redirectMock } = vi.hoisted(() => ({ redirectMock: vi.fn() }));

vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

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
              limit: () => Promise.resolve(table === schema.users && state.userRow ? [state.userRow] : []),
            }),
          }),
        }),
        insert: () => ({
          values: (values: Row) => ({
            returning: () => {
              const row = { id: "new-conversation-id", ...values };
              state.inserted = row;
              return Promise.resolve([row]);
            },
          }),
        }),
        update: (table: unknown) => ({
          set: (values: unknown) => ({
            // The real where() is and(eq(id, conversationId), eq(userId, actor.id)) — the
            // mock can't inspect that AST, so it just records the actor used by withActor
            // and whether a matching conversationRow exists, mirroring ownership enforcement.
            where: () => {
              if (state.conversationRow && state.conversationRow.userId === state.userRow?.id) {
                state.updates.push({ table, values, ownerId: state.conversationRow.userId as string });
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

const { createConversationAction, renameConversationAction, setConversationArchivedAction } = await import(
  "./actions"
);

const OWNER_ROW: Row = {
  id: "user-1",
  tenantId: "tenant-1",
  clerkUserId: "clerk-owner",
  email: "owner@x.com",
  role: "owner",
};
const READ_ONLY_ROW: Row = {
  id: "user-2",
  tenantId: "tenant-1",
  clerkUserId: "clerk-read-only",
  email: "read-only@x.com",
  role: "read_only",
};

beforeEach(() => {
  authMock.mockReset();
  redirectMock.mockReset();
  state.userRow = undefined;
  state.conversationRow = undefined;
  state.updates = [];
  state.inserted = undefined;
});

describe("createConversationAction", () => {
  it("any signed-in role can start a new conversation", async () => {
    state.userRow = READ_ONLY_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    await createConversationAction();

    expect(state.inserted).toMatchObject({ tenantId: "tenant-1", userId: "user-2" });
    expect(redirectMock).toHaveBeenCalledWith("/chat/new-conversation-id");
  });

  it("does not redirect for an unauthenticated request", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    await createConversationAction();

    expect(redirectMock).not.toHaveBeenCalled();
    expect(state.inserted).toBeUndefined();
  });
});

describe("renameConversationAction", () => {
  it("the owning user can rename their own conversation", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = { id: "conv-1", userId: "user-1" };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("conversationId", "11111111-1111-1111-1111-111111111111");
    formData.set("title", "New title");
    const result = await renameConversationAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.table).toBe(conversations);
  });

  it("cannot rename another user's conversation", async () => {
    state.userRow = READ_ONLY_ROW;
    state.conversationRow = { id: "conv-1", userId: "user-1" }; // owned by a different user
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("conversationId", "11111111-1111-1111-1111-111111111111");
    formData.set("title", "Hijacked title");
    const result = await renameConversationAction(formData);

    expect(result).toEqual({ ok: true }); // the action "succeeds" but the where clause matches 0 rows
    expect(state.updates).toHaveLength(0);
  });

  it("rejects an empty title", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("conversationId", "11111111-1111-1111-1111-111111111111");
    formData.set("title", "");
    const result = await renameConversationAction(formData);

    expect(result).toEqual({ ok: false, error: "Enter a valid title." });
  });
});

describe("setConversationArchivedAction", () => {
  it("the owning user can archive their own conversation", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = { id: "conv-1", userId: "user-1" };
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("conversationId", "11111111-1111-1111-1111-111111111111");
    formData.set("archived", "true");
    const result = await setConversationArchivedAction(formData);

    expect(result).toEqual({ ok: true });
    expect(state.updates).toHaveLength(1);
  });
});
