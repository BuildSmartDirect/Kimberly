import { z } from "zod";
import { ToolDefinitionSchema, type PermissionTier } from "./schemas";

/**
 * The 9 standard contract tools every agent's MCP server must expose, exactly
 * as named in docs/kimberly-agent-spec.md. Tiers are fixed by the spec, not
 * configurable per agent.
 */
export const STANDARD_TOOL_NAMES = [
  "agent.health",
  "agent.status",
  "agent.metrics",
  "agent.list_tools",
  "agent.pause",
  "agent.resume",
  "agent.kill",
  "agent.config.get",
  "agent.config.set",
] as const;
export type StandardToolName = (typeof STANDARD_TOOL_NAMES)[number];

export const STANDARD_TOOL_TIERS: Record<StandardToolName, PermissionTier> = {
  "agent.health": "read",
  "agent.status": "read",
  "agent.metrics": "read",
  "agent.list_tools": "read",
  "agent.pause": "act",
  "agent.resume": "act",
  "agent.kill": "act",
  "agent.config.get": "read",
  "agent.config.set": "approve",
};

export const NoInputSchema = z.object({}).strict();

export const HealthResultSchema = z.object({
  status: z.enum(["ok", "degraded", "down"]),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
});
export type HealthResult = z.infer<typeof HealthResultSchema>;

export const StatusResultSchema = z.object({
  runningJobs: z.number().int().nonnegative(),
  queueSize: z.number().int().nonnegative(),
  lastRunAt: z.string().datetime().nullable(),
  lastError: z.string().nullable(),
});
export type StatusResult = z.infer<typeof StatusResultSchema>;

export const MetricsInputSchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
});
export type MetricsInput = z.infer<typeof MetricsInputSchema>;

export const MetricsResultSchema = z.record(z.number());
export type MetricsResult = z.infer<typeof MetricsResultSchema>;

export const ListToolsResultSchema = z.object({
  tools: z.array(ToolDefinitionSchema),
});
export type ListToolsResult = z.infer<typeof ListToolsResultSchema>;

export const OkResultSchema = z.object({ ok: z.literal(true) });
export type OkResult = z.infer<typeof OkResultSchema>;

export const ConfigSchema = z.record(z.unknown());
export type Config = z.infer<typeof ConfigSchema>;

// Note: approve-tier tools additionally require an `approvalId` field, merged
// into the input at call time by createAgentServer() (see agent-server.ts) —
// it's not part of each tool's own schema, since it's a cross-cutting
// requirement of the "approve" tier rather than this tool's own business input.
export const ConfigSetInputSchema = z.object({
  patch: ConfigSchema,
});
export type ConfigSetInput = z.infer<typeof ConfigSetInputSchema>;

/** Backing implementation an agent supplies to createAgentServer() for the 9 standard tools. */
export interface StandardToolState {
  health(): HealthResult | Promise<HealthResult>;
  status(): StatusResult | Promise<StatusResult>;
  metrics(range: MetricsInput): MetricsResult | Promise<MetricsResult>;
  pause(): void | Promise<void>;
  resume(): void | Promise<void>;
  kill(): void | Promise<void>;
  configGet(): Config | Promise<Config>;
  configSet(patch: Config): Config | Promise<Config>;
}
