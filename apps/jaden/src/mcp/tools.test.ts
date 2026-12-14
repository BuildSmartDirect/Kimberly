import { describe, expect, it } from "vitest";
import { contacts } from "@/db/schema";
import { createJadenTools } from "./tools";

type Row = Record<string, unknown>;

function makeFakeDb(opts: { campaignRows?: Row[]; contactCount?: number } = {}) {
  const campaignRows = opts.campaignRows ?? [];
  const contactCount = opts.contactCount ?? 0;

  return {
    select(_fields?: unknown) {
      return {
        from(table: unknown) {
          if (table === contacts) {
            return { where: () => Promise.resolve([{ count: contactCount }]) };
          }
          return {
            leftJoin: () => ({
              where: (_condition: unknown) => ({
                orderBy: () => Promise.resolve(campaignRows),
                limit: (n: number) => Promise.resolve(campaignRows.slice(0, n)),
              }),
            }),
          };
        },
      };
    },
  } as never;
}

function findTool(tools: ReturnType<typeof createJadenTools>, name: string) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Tool "${name}" not found`);
  return tool;
}

const caller = { agentId: "jaden" };

describe("createJadenTools", () => {
  it("declares all 3 tools as read-tier", () => {
    const tools = createJadenTools(makeFakeDb());
    expect(tools.map((tool) => ({ name: tool.name, tier: tool.tier }))).toEqual([
      { name: "jaden.campaign.list", tier: "read" },
      { name: "jaden.campaign.stats.get", tier: "read" },
      { name: "jaden.contacts.count", tier: "read" },
    ]);
  });

  describe("jaden.campaign.list", () => {
    it("returns campaigns", async () => {
      const rows = [{ id: "c1", subject: "Holiday promo", status: "sent", sentAt: new Date(), recipients: 25, opens: 14, clicks: 5 }];
      const tools = createJadenTools(makeFakeDb({ campaignRows: rows }));
      const result = (await findTool(tools, "jaden.campaign.list").handler({}, caller)) as { campaigns: unknown[] };
      expect(result.campaigns).toEqual(rows);
    });
  });

  describe("jaden.campaign.stats.get", () => {
    it("returns one campaign's stats", async () => {
      const row = { id: "c1", subject: "Holiday promo", status: "sent", sentAt: new Date(), recipients: 25, opens: 14, clicks: 5, bounces: 1, unsubscribes: 0 };
      const tools = createJadenTools(makeFakeDb({ campaignRows: [row] }));
      const result = await findTool(tools, "jaden.campaign.stats.get").handler({ campaignId: "c1" }, caller);
      expect(result).toEqual(row);
    });

    it("throws for an unknown campaign id", async () => {
      const tools = createJadenTools(makeFakeDb({ campaignRows: [] }));
      await expect(findTool(tools, "jaden.campaign.stats.get").handler({ campaignId: "missing" }, caller)).rejects.toThrow(
        /No campaign with id/,
      );
    });
  });

  describe("jaden.contacts.count", () => {
    it("returns the contact count", async () => {
      const tools = createJadenTools(makeFakeDb({ contactCount: 25 }));
      const result = await findTool(tools, "jaden.contacts.count").handler({}, caller);
      expect(result).toEqual({ count: 25 });
    });
  });
});
