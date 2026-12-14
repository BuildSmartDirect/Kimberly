import "server-only";

import type { Database } from "@kimberly/db";
import { callAgentTool } from "@kimberly/sdk";

import { listAgents, loadAgentWithSecret, recordHealthCheck } from "@/brain/agents";
import { db } from "@/lib/db";

import { inngest } from "./client";

/**
 * The actual work, separated from the Inngest wrapper below so it's a plain
 * async function to unit test. One agent failing to respond never stops the
 * others — each is checked and recorded independently.
 */
export async function runAgentHealthChecks(database: Database): Promise<{ checked: number }> {
  const agentRows = await listAgents(database);
  const checkable = agentRows.filter((agent) => agent.status !== "paused" && agent.status !== "killed");

  for (const agent of checkable) {
    try {
      const { secret, mcpUrl } = await loadAgentWithSecret(database, agent.agentId);
      const health = (await callAgentTool({
        mcpUrl,
        agentId: agent.agentId,
        secret,
        toolName: "agent.health",
      })) as { status?: "ok" | "degraded" | "down" } | null;

      await recordHealthCheck(database, agent.agentId, {
        ok: health?.status === "ok" || health?.status === "degraded",
        status: health?.status ?? null,
      });
    } catch (error) {
      await recordHealthCheck(database, agent.agentId, {
        ok: false,
        errorMessage: error instanceof Error ? error.message : "Health check failed",
      });
    }
  }

  return { checked: checkable.length };
}

/** Kimberly's first real Inngest function: a 5-minute cron that health-checks every registered agent. */
export const checkAgentHealth = inngest.createFunction(
  { id: "agent-health-check", triggers: { cron: "*/5 * * * *" } },
  async ({ step }) => step.run("check-agents", () => runAgentHealthChecks(db)),
);
