import { z } from "zod";

/** Every agent tool is tagged with one of these tiers (docs/kimberly-agent-spec.md). */
export const PermissionTierSchema = z.enum(["read", "act", "approve"]);
export type PermissionTier = z.infer<typeof PermissionTierSchema>;

export const ToolDefinitionSchema = z.object({
  name: z.string().min(1),
  tier: PermissionTierSchema,
});
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

/** The `kimberly.agent.json` manifest an agent registers with Kimberly. */
export const AgentManifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  owner: z.string().min(1),
  version: z.string().min(1),
  mcp_url: z.string().url(),
  event_types: z.array(z.string().min(1)),
  tools: z.array(ToolDefinitionSchema),
  monthly_cost_cap_usd: z.number().nonnegative(),
});
export type AgentManifest = z.infer<typeof AgentManifestSchema>;

export const EventSeveritySchema = z.enum(["info", "warning", "error", "critical"]);
export type EventSeverity = z.infer<typeof EventSeveritySchema>;

/** The envelope every agent event uses, posted to Kimberly's /api/events. */
export const EventEnvelopeSchema = z.object({
  event_id: z.string().min(1),
  agent_id: z.string().min(1),
  type: z.string().min(1),
  severity: EventSeveritySchema,
  occurred_at: z.string().datetime(),
  tenant_id: z.string().min(1),
  summary: z.string().min(1),
  data: z.record(z.unknown()).default({}),
  cost_usd: z.number().nonnegative().optional(),
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;
