import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createAgentServer, defineTool, type AgentServer } from "./agent-server";
import type { StandardToolState } from "./contract";
import { callAgentTool, AgentToolCallError } from "./agent-client";

const SECRET = "shared-secret-for-jaden";
const AGENT_ID = "jaden";
const MCP_URL = "https://agent.example.test/mcp";

function makeState(): StandardToolState {
  return {
    health: () => ({ status: "ok", version: "1.0.0", uptimeSeconds: 42 }),
    status: () => ({ runningJobs: 0, queueSize: 0, lastRunAt: null, lastError: null }),
    metrics: () => ({ campaignsSent: 3 }),
    pause: () => {},
    resume: () => {},
    kill: () => {},
    configGet: () => ({ dailySendCap: 1000 }),
    configSet: (patch) => ({ dailySendCap: 1000, ...patch }),
  };
}

function makeServer(): AgentServer {
  return createAgentServer({
    agentId: AGENT_ID,
    tokenSecret: SECRET,
    state: makeState(),
    tools: [
      defineTool({
        name: "campaign.stats.get",
        tier: "read",
        handler: (): never => {
          throw new Error("boom");
        },
      }),
    ],
  });
}

/** Routes the client's requests straight into the in-process agent server, no real network. */
function fetchImplFor(server: AgentServer) {
  return (url: string | URL, init?: RequestInit) => server.handleRequest(new Request(url, init));
}

describe("callAgentTool", () => {
  it("calls a read-tier standard tool and returns its parsed result", async () => {
    const server = makeServer();
    const result = await callAgentTool({
      mcpUrl: MCP_URL,
      agentId: AGENT_ID,
      secret: SECRET,
      toolName: "agent.health",
      fetchImpl: fetchImplFor(server),
    });
    expect(result).toEqual({ status: "ok", version: "1.0.0", uptimeSeconds: 42 });
  });

  it("passes input through to the tool", async () => {
    const server = createAgentServer({
      agentId: AGENT_ID,
      tokenSecret: SECRET,
      state: makeState(),
      tools: [
        defineTool({
          name: "campaign.stats.get",
          tier: "read",
          inputSchema: z.object({ campaignId: z.string() }),
          handler: (input) => ({ campaignId: input.campaignId, opens: 10 }),
        }),
      ],
    });
    const result = await callAgentTool({
      mcpUrl: MCP_URL,
      agentId: AGENT_ID,
      secret: SECRET,
      toolName: "campaign.stats.get",
      input: { campaignId: "cmp_1" },
      fetchImpl: fetchImplFor(server),
    });
    expect(result).toEqual({ campaignId: "cmp_1", opens: 10 });
  });

  it("throws AgentToolCallError when the agent's tool handler errors", async () => {
    const server = makeServer();
    await expect(
      callAgentTool({
        mcpUrl: MCP_URL,
        agentId: AGENT_ID,
        secret: SECRET,
        toolName: "campaign.stats.get",
        fetchImpl: fetchImplFor(server),
      }),
    ).rejects.toThrow(AgentToolCallError);
  });

  it("throws AgentToolCallError when the agent is unreachable", async () => {
    await expect(
      callAgentTool({
        mcpUrl: MCP_URL,
        agentId: AGENT_ID,
        secret: SECRET,
        toolName: "agent.health",
        fetchImpl: async () => {
          throw new Error("network down");
        },
      }),
    ).rejects.toThrow(AgentToolCallError);
  });

  it("throws AgentToolCallError for an unknown tool name", async () => {
    const server = makeServer();
    await expect(
      callAgentTool({
        mcpUrl: MCP_URL,
        agentId: AGENT_ID,
        secret: SECRET,
        toolName: "not.a.real.tool",
        fetchImpl: fetchImplFor(server),
      }),
    ).rejects.toThrow(AgentToolCallError);
  });
});
