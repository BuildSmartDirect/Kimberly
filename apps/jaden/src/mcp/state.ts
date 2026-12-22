import "server-only";

import { desc, eq } from "drizzle-orm";
import type { Config, HealthResult, MetricsInput, MetricsResult, StandardToolState, StatusResult } from "@kimberly/sdk";
import { campaigns, campaignStats, jadenState } from "@/db/schema";
import type { Database } from "@/db/client";

const VERSION = "0.1.0";

async function getStateRow(db: Database) {
  const [row] = await db.select().from(jadenState).limit(1);
  if (!row) throw new Error("jaden_state has no row — did you run db:migrate/db:seed?");
  return row;
}

/** Backs createAgentServer()'s 9 standard contract tools against jaden_state. */
export function createJadenState(db: Database): StandardToolState {
  return {
    async health(): Promise<HealthResult> {
      const row = await getStateRow(db);
      const uptimeSeconds = Math.max(0, Math.floor((Date.now() - row.startedAt.getTime()) / 1000));
      return {
        status: row.status === "killed" ? "down" : row.status === "paused" ? "degraded" : "ok",
        version: VERSION,
        uptimeSeconds,
      };
    },

    async status(): Promise<StatusResult> {
      const [lastSent] = await db
        .select({ sentAt: campaigns.sentAt })
        .from(campaigns)
        .where(eq(campaigns.status, "sent"))
        .orderBy(desc(campaigns.sentAt))
        .limit(1);
      return {
        runningJobs: 0,
        queueSize: 0,
        lastRunAt: lastSent?.sentAt ? lastSent.sentAt.toISOString() : null,
        lastError: null,
      };
    },

    async metrics(range: MetricsInput): Promise<MetricsResult> {
      const from = new Date(range.from);
      const to = new Date(range.to);
      const rows = await db
        .select({
          sentAt: campaigns.sentAt,
          recipients: campaignStats.recipients,
          opens: campaignStats.opens,
          clicks: campaignStats.clicks,
        })
        .from(campaigns)
        .innerJoin(campaignStats, eq(campaignStats.campaignId, campaigns.id))
        .where(eq(campaigns.status, "sent"));

      const inRange = rows.filter((row) => row.sentAt && row.sentAt >= from && row.sentAt <= to);
      return {
        campaignsSent: inRange.length,
        recipients: inRange.reduce((sum, row) => sum + row.recipients, 0),
        opens: inRange.reduce((sum, row) => sum + row.opens, 0),
        clicks: inRange.reduce((sum, row) => sum + row.clicks, 0),
      };
    },

    async pause(): Promise<void> {
      const row = await getStateRow(db);
      await db.update(jadenState).set({ status: "paused" }).where(eq(jadenState.id, row.id));
    },

    async resume(): Promise<void> {
      const row = await getStateRow(db);
      await db.update(jadenState).set({ status: "running" }).where(eq(jadenState.id, row.id));
    },

    async kill(): Promise<void> {
      const row = await getStateRow(db);
      await db.update(jadenState).set({ status: "killed" }).where(eq(jadenState.id, row.id));
    },

    async configGet(): Promise<Config> {
      const row = await getStateRow(db);
      return row.config as Config;
    },

    async configSet(patch: Config): Promise<Config> {
      const row = await getStateRow(db);
      const next = { ...(row.config as Config), ...patch };
      await db.update(jadenState).set({ config: next }).where(eq(jadenState.id, row.id));
      return next;
    },
  };
}
