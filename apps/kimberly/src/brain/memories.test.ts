import { auditLog, memories } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  inserts: [] as Array<{ table: unknown; values: Row }>,
  updates: [] as Array<{ table: unknown; values: Row }>,
  deletes: [] as Array<{ table: unknown }>,
}));

const { embedForStorageMock } = vi.hoisted(() => ({ embedForStorageMock: vi.fn() }));
vi.mock("./embeddings", () => ({ embedForStorage: embedForStorageMock }));

function fakeDb() {
  return {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: () => Promise.resolve(),
        insert: (table: unknown) => ({
          values: (values: Row) => {
            state.inserts.push({ table, values });
            return {
              returning: () => Promise.resolve([{ id: "memory-1", ...values }]),
            };
          },
        }),
        update: (table: unknown) => ({
          set: (values: Row) => ({
            where: () => {
              state.updates.push({ table, values });
              return Promise.resolve();
            },
          }),
        }),
        delete: (table: unknown) => ({
          where: () => {
            state.deletes.push({ table });
            return Promise.resolve();
          },
        }),
      };
      return fn(tx);
    },
  };
}

const { extractRememberDirective, createMemory, updateMemory, setMemoryActive, deleteMemory } = await import(
  "./memories"
);

beforeEach(() => {
  state.inserts = [];
  state.updates = [];
  state.deletes = [];
  embedForStorageMock.mockReset();
  embedForStorageMock.mockResolvedValue([[0.1, 0.2, 0.3]]);
});

describe("extractRememberDirective", () => {
  it("extracts the content after a leading 'remember:' ", () => {
    expect(extractRememberDirective("remember: always add 5% waste on rebar quotes")).toBe(
      "always add 5% waste on rebar quotes",
    );
  });

  it("is case-insensitive and tolerates a comma or no punctuation", () => {
    expect(extractRememberDirective("Remember, call Dana back")).toBe("call Dana back");
    expect(extractRememberDirective("REMEMBER our lead time is 3 weeks")).toBe("our lead time is 3 weeks");
  });

  it("ignores leading/trailing whitespace", () => {
    expect(extractRememberDirective("  remember: trim me  ")).toBe("trim me");
  });

  it("returns null for an ordinary chat message", () => {
    expect(extractRememberDirective("what's our lead time?")).toBeNull();
  });

  it("returns null for 'remember' with nothing after it", () => {
    expect(extractRememberDirective("remember")).toBeNull();
    expect(extractRememberDirective("remember:   ")).toBeNull();
  });

  it("does not match 'remember' mid-sentence", () => {
    expect(extractRememberDirective("did you remember to call Dana?")).toBeNull();
  });
});

describe("createMemory", () => {
  it("embeds the content, inserts the memory, and writes an audit entry", async () => {
    const db = fakeDb();

    const result = await createMemory(db as never, {
      tenantId: "tenant-1",
      kind: "rule",
      content: "always add 5% waste on rebar quotes",
      sourceMessageId: "message-1",
      createdByUserId: "user-1",
    });

    expect(result).toEqual({ id: "memory-1" });
    expect(embedForStorageMock).toHaveBeenCalledWith(["always add 5% waste on rebar quotes"]);

    expect(state.inserts).toHaveLength(2);
    expect(state.inserts[0]?.table).toBe(memories);
    expect(state.inserts[0]?.values).toMatchObject({
      tenantId: "tenant-1",
      kind: "rule",
      content: "always add 5% waste on rebar quotes",
      embedding: [0.1, 0.2, 0.3],
      sourceMessageId: "message-1",
      createdByUserId: "user-1",
    });

    expect(state.inserts[1]?.table).toBe(auditLog);
    expect(state.inserts[1]?.values).toMatchObject({
      action: "memory.create",
      target: "memory:memory-1",
      result: "success",
      inputsSummary: { kind: "rule", contentLength: "always add 5% waste on rebar quotes".length },
    });
  });

  it("throws if Voyage returns no embedding", async () => {
    embedForStorageMock.mockResolvedValue([]);
    const db = fakeDb();

    await expect(
      createMemory(db as never, { tenantId: "tenant-1", kind: "fact", content: "x" }),
    ).rejects.toThrow(/no embedding/);
  });
});

describe("updateMemory", () => {
  it("re-embeds the content, updates the row, and audits it", async () => {
    const db = fakeDb();

    await updateMemory(db as never, {
      tenantId: "tenant-1",
      memoryId: "memory-1",
      content: "new content",
      actorUserId: "user-1",
    });

    expect(embedForStorageMock).toHaveBeenCalledWith(["new content"]);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.table).toBe(memories);
    expect(state.updates[0]?.values).toMatchObject({ content: "new content", embedding: [0.1, 0.2, 0.3] });
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]?.table).toBe(auditLog);
    expect(state.inserts[0]?.values).toMatchObject({ action: "memory.update", target: "memory:memory-1" });
  });
});

describe("setMemoryActive", () => {
  it("deactivates a memory and audits memory.deactivate", async () => {
    const db = fakeDb();

    await setMemoryActive(db as never, {
      tenantId: "tenant-1",
      memoryId: "memory-1",
      active: false,
      actorUserId: "user-1",
    });

    expect(state.updates[0]?.values).toMatchObject({ active: false });
    expect(state.inserts[0]?.values).toMatchObject({ action: "memory.deactivate" });
  });

  it("reactivates a memory and audits memory.activate", async () => {
    const db = fakeDb();

    await setMemoryActive(db as never, {
      tenantId: "tenant-1",
      memoryId: "memory-1",
      active: true,
      actorUserId: "user-1",
    });

    expect(state.updates[0]?.values).toMatchObject({ active: true });
    expect(state.inserts[0]?.values).toMatchObject({ action: "memory.activate" });
  });
});

describe("deleteMemory", () => {
  it("deletes the row and audits memory.delete", async () => {
    const db = fakeDb();

    await deleteMemory(db as never, { tenantId: "tenant-1", memoryId: "memory-1", actorUserId: "user-1" });

    expect(state.deletes).toHaveLength(1);
    expect(state.deletes[0]?.table).toBe(memories);
    expect(state.inserts[0]?.values).toMatchObject({ action: "memory.delete", target: "memory:memory-1" });
  });
});
