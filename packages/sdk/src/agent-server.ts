import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  ConfigSetInputSchema,
  MetricsInputSchema,
  NoInputSchema,
  STANDARD_TOOL_NAMES,
  STANDARD_TOOL_TIERS,
  type StandardToolState,
} from "./contract";
import {
  ApprovalRejectedError,
  ApprovalRequiredError,
  UnauthorizedError,
  UnknownToolError,
} from "./errors";
import { verifyAccessToken } from "./token";
import { ToolDefinitionSchema, type PermissionTier, type ToolDefinition } from "./schemas";

/** The caller identity attached once createAgentServer()'s own bearer-token check passes. */
export interface VerifiedCaller {
  agentId: string;
}

export interface AgentToolDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  tier: PermissionTier;
  description?: string;
  /** Validates this tool's own business input. Approve-tier tools get `approvalId` enforced separately, not via this schema. */
  inputSchema?: z.ZodType<TInput>;
  handler: (input: TInput, caller: VerifiedCaller) => TOutput | Promise<TOutput>;
}

/** An `AgentToolDefinition` with its input/output generics erased, so a batch of differently-typed tools can live in one array. Build these with `defineTool()`. */
export interface ErasedAgentTool {
  name: string;
  tier: PermissionTier;
  description?: string;
  inputSchema?: z.ZodType;
  handler: (input: unknown, caller: VerifiedCaller) => unknown | Promise<unknown>;
}

/**
 * Wraps a strongly-typed tool definition for use in `createAgentServer()`'s
 * `tools` array. A plain array literal of `AgentToolDefinition<TInput, TOutput>`
 * would force every entry to the array's single element type (TypeScript
 * can't infer a different TInput/TOutput per literal in that position), which
 * then rejects any handler whose parameter is narrower than `unknown`.
 * `defineTool()` captures each tool's own generics at the call site instead,
 * and performs the one cast this requires: by the time `handler` actually
 * runs, `createAgentServer()` has already parsed the raw input through this
 * same tool's `inputSchema`, so the value really does match `TInput` here —
 * the cast just restates, for the type checker, an invariant the runtime
 * already enforces.
 */
export function defineTool<TInput, TOutput>(
  tool: AgentToolDefinition<TInput, TOutput>,
): ErasedAgentTool {
  return {
    name: tool.name,
    tier: tool.tier,
    description: tool.description,
    inputSchema: tool.inputSchema,
    handler: (input, caller) => tool.handler(input as TInput, caller),
  };
}

export interface CreateAgentServerOptions {
  agentId: string;
  /** Shared secret used to verify Kimberly's bearer tokens for this agent. */
  tokenSecret: string;
  /** Backing implementation for the 9 standard contract tools. */
  state: StandardToolState;
  /** Agent-specific tools, on top of the standard contract. Build each with `defineTool()`. */
  tools?: ErasedAgentTool[];
  /**
   * Checks a one-time approval ID for an approve-tier call before it runs.
   * Not configuring this means every approve-tier call is rejected — fail
   * closed, matching "deny by default" rather than silently allowing
   * approve-tier actions once nobody wires up real verification.
   */
  verifyApproval?: (
    approvalId: string,
    toolName: string,
    input: unknown,
  ) => boolean | Promise<boolean>;
}

interface RegisteredTool {
  tier: PermissionTier;
  description?: string;
  inputSchema?: z.ZodType;
  handler: (input: unknown, caller: VerifiedCaller) => unknown | Promise<unknown>;
}

export interface AgentServer {
  listTools(): ToolDefinition[];
  /** Core dispatcher: tier enforcement + approval check + input validation, then the tool's handler. Used by handleRequest, and directly in tests. */
  callTool(name: string, rawInput: unknown, caller: VerifiedCaller | undefined): Promise<unknown>;
  /** Full Streamable HTTP entrypoint: verifies the bearer token, then runs the MCP protocol over it. */
  handleRequest(request: Request): Promise<Response>;
}

export function createAgentServer(options: CreateAgentServerOptions): AgentServer {
  const { agentId, tokenSecret, state, tools = [], verifyApproval } = options;

  for (const tool of tools) {
    if ((STANDARD_TOOL_NAMES as readonly string[]).includes(tool.name)) {
      throw new Error(`Tool name "${tool.name}" collides with a standard contract tool`);
    }
  }

  const registry = new Map<string, RegisteredTool>();
  registry.set("agent.health", {
    tier: STANDARD_TOOL_TIERS["agent.health"],
    inputSchema: NoInputSchema,
    handler: () => state.health(),
  });
  registry.set("agent.status", {
    tier: STANDARD_TOOL_TIERS["agent.status"],
    inputSchema: NoInputSchema,
    handler: () => state.status(),
  });
  registry.set("agent.metrics", {
    tier: STANDARD_TOOL_TIERS["agent.metrics"],
    inputSchema: MetricsInputSchema,
    handler: (input) => state.metrics(input as z.infer<typeof MetricsInputSchema>),
  });
  registry.set("agent.list_tools", {
    tier: STANDARD_TOOL_TIERS["agent.list_tools"],
    inputSchema: NoInputSchema,
    handler: () => ({ tools: listTools() }),
  });
  registry.set("agent.pause", {
    tier: STANDARD_TOOL_TIERS["agent.pause"],
    inputSchema: NoInputSchema,
    handler: async () => {
      await state.pause();
      return { ok: true };
    },
  });
  registry.set("agent.resume", {
    tier: STANDARD_TOOL_TIERS["agent.resume"],
    inputSchema: NoInputSchema,
    handler: async () => {
      await state.resume();
      return { ok: true };
    },
  });
  registry.set("agent.kill", {
    tier: STANDARD_TOOL_TIERS["agent.kill"],
    inputSchema: NoInputSchema,
    handler: async () => {
      await state.kill();
      return { ok: true };
    },
  });
  registry.set("agent.config.get", {
    tier: STANDARD_TOOL_TIERS["agent.config.get"],
    inputSchema: NoInputSchema,
    handler: () => state.configGet(),
  });
  registry.set("agent.config.set", {
    tier: STANDARD_TOOL_TIERS["agent.config.set"],
    inputSchema: ConfigSetInputSchema,
    handler: (input) => state.configSet((input as { patch: Record<string, unknown> }).patch),
  });
  for (const tool of tools) {
    registry.set(tool.name, tool);
  }

  function listTools(): ToolDefinition[] {
    const entries: ToolDefinition[] = STANDARD_TOOL_NAMES.map((name) => ({
      name,
      tier: STANDARD_TOOL_TIERS[name],
    }));
    for (const tool of tools) {
      entries.push(ToolDefinitionSchema.parse({ name: tool.name, tier: tool.tier }));
    }
    return entries;
  }

  async function callTool(
    name: string,
    rawInput: unknown,
    caller: VerifiedCaller | undefined,
  ): Promise<unknown> {
    // Defense in depth: even if something calls callTool() directly without
    // going through handleRequest()'s bearer-token check, no caller means no access.
    if (!caller) throw new UnauthorizedError();

    const tool = registry.get(name);
    if (!tool) throw new UnknownToolError(`Unknown tool: ${name}`);

    let input: unknown = rawInput ?? {};
    if (tool.tier === "approve") {
      const { approvalId, ...rest } = (input ?? {}) as Record<string, unknown>;
      if (typeof approvalId !== "string" || approvalId.length === 0) {
        throw new ApprovalRequiredError();
      }
      const approved = verifyApproval ? await verifyApproval(approvalId, name, rest) : false;
      if (!approved) throw new ApprovalRejectedError();
      input = rest;
    }

    const parsed = tool.inputSchema ? tool.inputSchema.parse(input) : input;
    return tool.handler(parsed, caller);
  }

  async function handleRequest(request: Request): Promise<Response> {
    const authHeader = request.headers.get("authorization") ?? "";
    const [scheme, token] = authHeader.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      return Response.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }

    let caller: VerifiedCaller;
    try {
      const verified = await verifyAccessToken({ token, agentId, secret: tokenSecret });
      caller = { agentId: verified.agentId };
    } catch {
      return Response.json({ error: "Invalid or expired access token" }, { status: 401 });
    }

    const mcpServer = new McpServer({ name: agentId, version: "1.0.0" });
    for (const [name, tool] of registry) {
      mcpServer.registerTool(
        name,
        { description: tool.description, inputSchema: tool.inputSchema ?? NoInputSchema },
        async (args: unknown) => {
          try {
            const result = await callTool(name, args, caller);
            return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
          } catch (error) {
            const message = error instanceof Error ? error.message : "Tool call failed";
            return { content: [{ type: "text" as const, text: message }], isError: true };
          }
        },
      );
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await mcpServer.connect(transport);
    return transport.handleRequest(request, {
      authInfo: { token: "", clientId: caller.agentId, scopes: [`agent:${caller.agentId}`] },
    });
  }

  return { listTools, callTool, handleRequest };
}
