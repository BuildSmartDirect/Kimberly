import "server-only";

import { count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { defineTool, type ErasedAgentTool } from "@kimberly/sdk";
import { campaigns, campaignStats, contacts } from "@/db/schema";
import type { Database } from "@/db/client";

const CampaignListInputSchema = z.object({
  status: z.enum(["draft", "sent", "failed"]).optional(),
});

const CampaignStatsGetInputSchema = z.object({
  campaignId: z.string().uuid(),
});

const ContactsCountInputSchema = z.object({
  listId: z.string().uuid().optional(),
});

/** The 3 Jaden-specific read-tier tools (docs/phases.md Part C). */
export function createJadenTools(db: Database): ErasedAgentTool[] {
  return [
    defineTool({
      name: "jaden.campaign.list",
      tier: "read",
      description: "List campaigns, optionally filtered by status, with their send stats.",
      inputSchema: CampaignListInputSchema,
      handler: async ({ status }) => {
        const rows = await db
          .select({
            id: campaigns.id,
            subject: campaigns.subject,
            status: campaigns.status,
            sentAt: campaigns.sentAt,
            recipients: campaignStats.recipients,
            opens: campaignStats.opens,
            clicks: campaignStats.clicks,
          })
          .from(campaigns)
          .leftJoin(campaignStats, eq(campaignStats.campaignId, campaigns.id))
          .where(status ? eq(campaigns.status, status) : undefined)
          .orderBy(desc(campaigns.createdAt));
        return { campaigns: rows };
      },
    }),

    defineTool({
      name: "jaden.campaign.stats.get",
      tier: "read",
      description: "Get full stats for one campaign by id.",
      inputSchema: CampaignStatsGetInputSchema,
      handler: async ({ campaignId }) => {
        const [row] = await db
          .select({
            id: campaigns.id,
            subject: campaigns.subject,
            status: campaigns.status,
            sentAt: campaigns.sentAt,
            recipients: campaignStats.recipients,
            opens: campaignStats.opens,
            clicks: campaignStats.clicks,
            bounces: campaignStats.bounces,
            unsubscribes: campaignStats.unsubscribes,
          })
          .from(campaigns)
          .leftJoin(campaignStats, eq(campaignStats.campaignId, campaigns.id))
          .where(eq(campaigns.id, campaignId))
          .limit(1);
        if (!row) throw new Error(`No campaign with id "${campaignId}"`);
        return row;
      },
    }),

    defineTool({
      name: "jaden.contacts.count",
      tier: "read",
      description: "Count contacts, optionally filtered to one list.",
      inputSchema: ContactsCountInputSchema,
      handler: async ({ listId }) => {
        const [row] = await db
          .select({ count: count() })
          .from(contacts)
          .where(listId ? eq(contacts.listId, listId) : undefined);
        return { count: row?.count ?? 0 };
      },
    }),
  ];
}
