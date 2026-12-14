import { createAgentServer } from "@kimberly/sdk";
import { getDb } from "@/db/client";
import { env } from "@/lib/env";
import { createJadenState } from "@/mcp/state";
import { createJadenTools } from "@/mcp/tools";

// No verifyApproval configured — the one approve-tier standard tool
// (agent.config.set) fails closed, correct since approvals aren't wired up
// anywhere yet (Phase 6).
const server = createAgentServer({
  agentId: "jaden",
  tokenSecret: env.KIMBERLY_SHARED_SECRET,
  state: createJadenState(getDb()),
  tools: createJadenTools(getDb()),
});

export async function POST(request: Request): Promise<Response> {
  return server.handleRequest(request);
}
