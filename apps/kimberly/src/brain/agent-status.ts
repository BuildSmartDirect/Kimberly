import "server-only";

import type { Database } from "@kimberly/db";
import { agents } from "@kimberly/db";
import { AgentManifestSchema } from "@kimberly/sdk";

/**
 * Plain-string summary of registered agents for the system prompt — trusted,
 * first-party content (it's built from Kimberly's own registry/health-check
 * state), not agent-supplied free text.
 *
 * Lists each agent's read-tier tool names so the model knows exactly what to
 * pass as call_agent_tool's toolName — without this, the model has no way to
 * know an agent's actual tool names and just guesses at plausible-sounding
 * ones, which callAgentReadTool() then rejects as not read-tier/not found.
 */
export async function getAgentStatusSummary(db: Database): Promise<string | null> {
  const rows = await db
    .select({ agentId: agents.agentId, name: agents.name, status: agents.status, manifest: agents.manifest })
    .from(agents)
    .orderBy(agents.createdAt);
  if (rows.length === 0) return null;

  return rows
    .map((row) => {
      const manifest = AgentManifestSchema.parse(row.manifest);
      const readToolNames = manifest.tools.filter((tool) => tool.tier === "read").map((tool) => tool.name);
      const toolsNote =
        readToolNames.length > 0 ? ` — read tools: ${readToolNames.join(", ")}` : " — no read-tier tools";
      return `- ${row.name} (id: ${row.agentId}): ${row.status}${toolsNote}`;
    })
    .join("\n");
}
