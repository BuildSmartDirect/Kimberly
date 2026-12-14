import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { createAccessToken } from "./token";

/**
 * Kimberly-side MCP client: mints a short-lived access token for the target
 * agent (via createAccessToken(), the same mechanism createAgentServer()'s
 * handleRequest() verifies on the other end) and calls one of its tools over
 * Streamable HTTP. There's no connection pooling/reuse here on purpose — each
 * call is a fresh, short-lived connection, matching how infrequently Kimberly
 * calls out (a chat turn, a 5-minute health check, an owner's button click),
 * not a high-throughput path that would need a persistent client.
 */
export interface CallAgentToolOptions {
  mcpUrl: string;
  agentId: string;
  /** The agent's shared secret, already decrypted by the caller. */
  secret: string;
  toolName: string;
  input?: Record<string, unknown>;
  /** Test seam: injected in place of global fetch, e.g. to call an in-process agent server directly. */
  fetchImpl?: FetchLike;
}

export class AgentToolCallError extends Error {}

export async function callAgentTool({
  mcpUrl,
  agentId,
  secret,
  toolName,
  input,
  fetchImpl,
}: CallAgentToolOptions): Promise<unknown> {
  const token = await createAccessToken({ agentId, secret });

  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: fetchImpl,
  });
  const client = new Client({ name: "kimberly", version: "1.0.0" });

  try {
    await client.connect(transport);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection failed";
    throw new AgentToolCallError(`Could not connect to agent "${agentId}" at ${mcpUrl}: ${message}`);
  }

  try {
    const result = await client.callTool({ name: toolName, arguments: input });
    const content = Array.isArray(result.content) ? result.content : [];
    const textPart = content.find((part): part is { type: "text"; text: string } => part.type === "text");

    if (result.isError) {
      throw new AgentToolCallError(
        `Agent "${agentId}" rejected tool "${toolName}": ${textPart?.text ?? "unknown error"}`,
      );
    }
    if (!textPart) {
      throw new AgentToolCallError(`Agent "${agentId}" returned no text content for tool "${toolName}"`);
    }
    try {
      return JSON.parse(textPart.text);
    } catch {
      // Tolerate a tool that returns plain text rather than createAgentServer()'s
      // usual JSON.stringify(result) convention.
      return textPart.text;
    }
  } catch (error) {
    if (error instanceof AgentToolCallError) throw error;
    const message = error instanceof Error ? error.message : "Tool call failed";
    throw new AgentToolCallError(`Calling "${toolName}" on agent "${agentId}" failed: ${message}`);
  } finally {
    await client.close();
  }
}
