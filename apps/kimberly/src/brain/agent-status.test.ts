import { describe, expect, it } from "vitest";

import { getAgentStatusSummary } from "./agent-status";

type Row = Record<string, unknown>;

function makeFakeDb(rows: Row[]) {
  return {
    select(_fields?: unknown) {
      return {
        from() {
          return { orderBy: () => Promise.resolve(rows) };
        },
      };
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function manifest(tools: Array<{ name: string; tier: "read" | "act" | "approve" }>) {
  return {
    id: "jaden",
    name: "Jaden",
    owner: "owner",
    version: "1.0.0",
    mcp_url: "https://example.com/mcp",
    event_types: ["campaign.sent"],
    tools,
    monthly_cost_cap_usd: 10,
  };
}

describe("getAgentStatusSummary", () => {
  it("returns null when no agents are registered", async () => {
    const db = makeFakeDb([]);
    expect(await getAgentStatusSummary(db)).toBeNull();
  });

  it("lists each agent's read-tier tool names, so the model knows what to call", async () => {
    const db = makeFakeDb([
      {
        agentId: "jaden",
        name: "Jaden",
        status: "online",
        manifest: manifest([
          { name: "jaden.campaign.list", tier: "read" },
          { name: "jaden.campaign.stats.get", tier: "read" },
          { name: "jaden.campaign.send", tier: "approve" },
        ]),
      },
    ]);

    const summary = await getAgentStatusSummary(db);

    expect(summary).toContain("Jaden (id: jaden): online");
    expect(summary).toContain("jaden.campaign.list, jaden.campaign.stats.get");
    expect(summary).not.toContain("jaden.campaign.send");
  });

  it("notes when an agent has no read-tier tools", async () => {
    const db = makeFakeDb([
      { agentId: "jaden", name: "Jaden", status: "online", manifest: manifest([{ name: "jaden.send", tier: "act" }]) },
    ]);

    const summary = await getAgentStatusSummary(db);

    expect(summary).toContain("no read-tier tools");
  });
});
