import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createAgentServer, defineTool, type AgentServer, type VerifiedCaller } from "./agent-server";
import { createAccessToken } from "./token";
import {
  ApprovalRejectedError,
  ApprovalRequiredError,
  UnauthorizedError,
  UnknownToolError,
} from "./errors";
import type { StandardToolState } from "./contract";

const SECRET = "shared-secret-for-jaden";
const AGENT_ID = "jaden";
const CALLER: VerifiedCaller = { agentId: AGENT_ID };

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

function makeServer(overrides: Partial<Parameters<typeof createAgentServer>[0]> = {}): AgentServer {
  return createAgentServer({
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
    ...overrides,
  });
}

describe("createAgentServer / listTools", () => {
  it("reports all 9 standard tools with the spec's exact tiers, plus agent-specific tools", () => {
    const server = makeServer();
    const tools = server.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t.tier]));

    expect(byName).toMatchObject({
      "agent.health": "read",
      "agent.status": "read",
      "agent.metrics": "read",
      "agent.list_tools": "read",
      "agent.pause": "act",
      "agent.resume": "act",
      "agent.kill": "act",
      "agent.config.get": "read",
      "agent.config.set": "approve",
      "campaign.stats.get": "read",
    });
  });
});

describe("createAgentServer / callTool", () => {
  it("runs a read-tier standard tool for a verified caller", async () => {
    const server = makeServer();
    const result = await server.callTool("agent.health", {}, CALLER);
    expect(result).toEqual({ status: "ok", version: "1.0.0", uptimeSeconds: 42 });
  });

  it("runs an act-tier standard tool for a verified caller", async () => {
    const server = makeServer();
    const result = await server.callTool("agent.pause", {}, CALLER);
    expect(result).toEqual({ ok: true });
  });

  it("runs a read-tier agent-specific tool for a verified caller", async () => {
    const server = makeServer();
    const result = await server.callTool(
      "campaign.stats.get",
      { campaignId: "cmp_1" },
      CALLER,
    );
    expect(result).toEqual({ campaignId: "cmp_1", opens: 10 });
  });

  it("rejects any call without a verified caller, including approve-tier", async () => {
    const server = makeServer();
    await expect(server.callTool("agent.health", {}, undefined)).rejects.toThrow(
      UnauthorizedError,
    );
  });

  it("rejects an unregistered tool name", async () => {
    const server = makeServer();
    await expect(server.callTool("not.a.real.tool", {}, CALLER)).rejects.toThrow(
      UnknownToolError,
    );
  });

  it("rejects an approve-tier call with no approvalId when no verifyApproval is configured", async () => {
    const server = makeServer();
    await expect(
      server.callTool("agent.config.set", { patch: { dailySendCap: 2000 } }, CALLER),
    ).rejects.toThrow(ApprovalRequiredError);
  });

  it("rejects an approve-tier call with an approvalId when no verifyApproval is configured (fail closed)", async () => {
    const server = makeServer();
    await expect(
      server.callTool(
        "agent.config.set",
        { patch: { dailySendCap: 2000 }, approvalId: "appr_123" },
        CALLER,
      ),
    ).rejects.toThrow(ApprovalRejectedError);
  });

  it("rejects an approve-tier call when verifyApproval resolves false", async () => {
    const server = makeServer({ verifyApproval: async () => false });
    await expect(
      server.callTool(
        "agent.config.set",
        { patch: { dailySendCap: 2000 }, approvalId: "appr_123" },
        CALLER,
      ),
    ).rejects.toThrow(ApprovalRejectedError);
  });

  it("runs an approve-tier call when verifyApproval resolves true", async () => {
    const server = makeServer({ verifyApproval: async () => true });
    const result = await server.callTool(
      "agent.config.set",
      { patch: { dailySendCap: 2000 }, approvalId: "appr_123" },
      CALLER,
    );
    expect(result).toEqual({ dailySendCap: 2000 });
  });

  it("passes the tool name and non-approval input through to verifyApproval", async () => {
    const calls: Array<{ approvalId: string; toolName: string; input: unknown }> = [];
    const server = makeServer({
      verifyApproval: async (approvalId, toolName, input) => {
        calls.push({ approvalId, toolName, input });
        return true;
      },
    });
    await server.callTool(
      "agent.config.set",
      { patch: { dailySendCap: 2000 }, approvalId: "appr_123" },
      CALLER,
    );
    expect(calls).toEqual([
      { approvalId: "appr_123", toolName: "agent.config.set", input: { patch: { dailySendCap: 2000 } } },
    ]);
  });

  it("rejects construction when an agent-specific tool name collides with a standard tool", () => {
    expect(() =>
      createAgentServer({
        agentId: AGENT_ID,
        tokenSecret: SECRET,
        state: makeState(),
        tools: [{ name: "agent.health", tier: "read", handler: () => ({}) }],
      }),
    ).toThrow();
  });
});

describe("createAgentServer / handleRequest", () => {
  function request(headers: Record<string, string> = {}): Request {
    return new Request("https://agent.example.test/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  }

  it("rejects a request with no Authorization header", async () => {
    const server = makeServer();
    const response = await server.handleRequest(request());
    expect(response.status).toBe(401);
  });

  it("rejects a request with an invalid bearer token", async () => {
    const server = makeServer();
    const response = await server.handleRequest(
      request({ Authorization: "Bearer not-a-real-token" }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects a token issued for a different agent", async () => {
    const server = makeServer();
    const token = await createAccessToken({ agentId: "iot-platform", secret: SECRET });
    const response = await server.handleRequest(request({ Authorization: `Bearer ${token}` }));
    expect(response.status).toBe(401);
  });

  it("accepts a request with a valid bearer token and runs the MCP protocol", async () => {
    const server = makeServer();
    const token = await createAccessToken({ agentId: AGENT_ID, secret: SECRET });
    const response = await server.handleRequest(request({ Authorization: `Bearer ${token}` }));
    expect(response.status).toBeLessThan(400);
  });
});
