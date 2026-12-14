import { describe, expect, it } from "vitest";
import { jadenState } from "@/db/schema";
import { createJadenState } from "./state";

type Row = Record<string, unknown>;

function awaitable<T>(value: T, extras: Record<string, unknown> = {}) {
  return Object.assign(Promise.resolve(value), extras);
}

function makeFakeDb(opts: { stateRow?: Row; campaignRows?: Row[] } = {}) {
  let stateRow: Row = opts.stateRow ?? { id: "state-1", status: "running", config: {}, startedAt: new Date(Date.now() - 60_000) };
  const campaignRows = opts.campaignRows ?? [];
  const updates: Row[] = [];

  return {
    select(_fields?: unknown) {
      return {
        from(table: unknown) {
          if (table === jadenState) {
            return { limit: () => Promise.resolve([stateRow]) };
          }
          return {
            innerJoin: () => ({
              where: () => Promise.resolve(campaignRows),
            }),
            where: () => ({
              orderBy: () => ({
                limit: () => Promise.resolve(campaignRows.slice(0, 1)),
              }),
            }),
          };
        },
      };
    },
    update(table: unknown) {
      if (table !== jadenState) throw new Error("Unexpected update target");
      return {
        set: (values: Row) => ({
          where: () => {
            stateRow = { ...stateRow, ...values };
            updates.push(values);
            return awaitable(undefined);
          },
        }),
      };
    },
    _updates: updates,
  } as never;
}

describe("createJadenState", () => {
  it("health() reports ok while running", async () => {
    const state = createJadenState(makeFakeDb());
    const health = await state.health();
    expect(health.status).toBe("ok");
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it("health() reports degraded while paused and down while killed", async () => {
    const paused = createJadenState(makeFakeDb({ stateRow: { id: "s", status: "paused", config: {}, startedAt: new Date() } }));
    expect((await paused.health()).status).toBe("degraded");

    const killed = createJadenState(makeFakeDb({ stateRow: { id: "s", status: "killed", config: {}, startedAt: new Date() } }));
    expect((await killed.health()).status).toBe("down");
  });

  it("status() reflects the latest sent campaign", async () => {
    const sentAt = new Date("2026-01-01T00:00:00Z");
    const state = createJadenState(makeFakeDb({ campaignRows: [{ sentAt }] }));
    const status = await state.status();
    expect(status.lastRunAt).toBe(sentAt.toISOString());
    expect(status.runningJobs).toBe(0);
  });

  it("metrics() sums campaigns within the date range", async () => {
    const inRange = { sentAt: new Date("2026-06-01T00:00:00Z"), recipients: 10, opens: 4, clicks: 2 };
    const outOfRange = { sentAt: new Date("2025-01-01T00:00:00Z"), recipients: 99, opens: 99, clicks: 99 };
    const state = createJadenState(makeFakeDb({ campaignRows: [inRange, outOfRange] }));
    const metrics = await state.metrics({ from: "2026-01-01T00:00:00Z", to: "2026-12-31T00:00:00Z" });
    expect(metrics).toEqual({ campaignsSent: 1, recipients: 10, opens: 4, clicks: 2 });
  });

  it("pause()/resume()/kill() update status", async () => {
    const db = makeFakeDb();
    const state = createJadenState(db);
    await state.pause();
    expect((await state.health()).status).toBe("degraded");
    await state.resume();
    expect((await state.health()).status).toBe("ok");
    await state.kill();
    expect((await state.health()).status).toBe("down");
  });

  it("configGet()/configSet() round-trip a patch", async () => {
    const state = createJadenState(makeFakeDb());
    expect(await state.configGet()).toEqual({});
    const next = await state.configSet({ dailySendCap: 500 });
    expect(next).toEqual({ dailySendCap: 500 });
    expect(await state.configGet()).toEqual({ dailySendCap: 500 });
  });
});
