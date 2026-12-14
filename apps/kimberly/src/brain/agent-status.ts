import "server-only";

import type { Database } from "@kimberly/db";

import { listAgents } from "./agents";

/**
 * Plain-string summary of registered agents for the system prompt — trusted,
 * first-party content (it's built from Kimberly's own registry/health-check
 * state), not agent-supplied free text.
 */
export async function getAgentStatusSummary(db: Database): Promise<string | null> {
  const agentRows = await listAgents(db);
  if (agentRows.length === 0) return null;

  return agentRows
    .map((agent) => `- ${agent.name} (id: ${agent.agentId}): ${agent.status}`)
    .join("\n");
}
