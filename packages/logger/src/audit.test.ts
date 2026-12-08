import type { Database } from "@kimberly/db";
import { describe, expect, it, vi } from "vitest";

import { writeAudit } from "./audit";

function fakeDb() {
  const executed: unknown[] = [];
  const inserted: Array<{ table: unknown; values: unknown }> = [];

  const tx = {
    execute: vi.fn((query: unknown) => {
      executed.push(query);
      return Promise.resolve();
    }),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((values: unknown) => {
        inserted.push({ table, values });
        return Promise.resolve();
      }),
    })),
  };

  const db = {
    transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn(tx)),
  } as unknown as Database;

  return { db, executed, inserted };
}

describe("writeAudit", () => {
  it("sets the tenant context and inserts one sanitized row", async () => {
    const { db, executed, inserted } = fakeDb();

    await writeAudit(db, {
      tenantId: "tenant-1",
      actorUserId: "user-1",
      action: "settings.update",
      target: "settings:ai_model",
      inputsSummary: { field: "ai_model" },
      result: "success",
      ip: "203.0.113.1",
    });

    expect(executed).toHaveLength(1);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.values).toMatchObject({
      tenantId: "tenant-1",
      actorUserId: "user-1",
      action: "settings.update",
      target: "settings:ai_model",
      inputsSummary: { field: "ai_model" },
      result: "success",
      approvalId: null,
      ip: "203.0.113.1",
    });
  });

  it("defaults optional fields to null", async () => {
    const { db, inserted } = fakeDb();

    await writeAudit(db, { tenantId: "tenant-1", action: "user.sign_in", result: "success" });

    expect(inserted[0]?.values).toMatchObject({
      actorUserId: null,
      target: null,
      inputsSummary: null,
      approvalId: null,
      ip: null,
    });
  });
});
