import "server-only";

import { randomUUID } from "node:crypto";
import type { Database } from "@kimberly/db";
import { agents, agentCredentials, agentHealthChecks } from "@kimberly/db";
import { desc, eq } from "drizzle-orm";
import { writeAudit } from "@kimberly/logger";
import {
  AgentManifestSchema,
  callAgentTool,
  createAccessToken,
  type AgentManifest,
} from "@kimberly/sdk";
import { decryptSecret, encryptSecret, generateAgentSecret } from "@/lib/agent-credentials";

export class AgentNotFoundError extends Error {}
export class AgentAlreadyRegisteredError extends Error {}
export class AgentToolTierError extends Error {}

export type AgentStatus = "registered" | "online" | "down" | "paused" | "killed";

export interface RegisteredAgent {
  id: string;
  agentId: string;
  name: string;
  mcpUrl: string;
  status: AgentStatus;
  monthlyCostCapCents: number | null;
  createdAt: Date;
}

function toRegisteredAgent(row: typeof agents.$inferSelect): RegisteredAgent {
  return {
    id: row.id,
    agentId: row.agentId,
    name: row.name,
    mcpUrl: row.mcpUrl,
    status: row.status as AgentStatus,
    monthlyCostCapCents: row.monthlyCostCapCents,
    createdAt: row.createdAt,
  };
}

/**
 * Validates and stores a new agent's manifest, generates its one shared
 * secret (shown once, in the return value, and never stored in plaintext),
 * and issues an opaque OAuth-style client id alongside it.
 */
export async function registerAgent(
  db: Database,
  params: { manifest: unknown; actorUserId: string; tenantId: string },
): Promise<{ agent: RegisteredAgent; secret: string }> {
  const manifest: AgentManifest = AgentManifestSchema.parse(params.manifest);

  const [existing] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.agentId, manifest.id))
    .limit(1);
  if (existing) {
    throw new AgentAlreadyRegisteredError(`Agent "${manifest.id}" is already registered`);
  }

  const [agentRow] = await db
    .insert(agents)
    .values({
      agentId: manifest.id,
      name: manifest.name,
      mcpUrl: manifest.mcp_url,
      manifest,
      monthlyCostCapCents: Math.round(manifest.monthly_cost_cap_usd * 100),
    })
    .returning();
  if (!agentRow) throw new Error("Failed to insert agent");

  const secret = generateAgentSecret();
  await db.insert(agentCredentials).values({
    agentId: agentRow.id,
    clientId: `client_${randomUUID()}`,
    encryptedSecret: encryptSecret(secret),
  });

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: "agent.register",
    target: `agent:${manifest.id}`,
    inputsSummary: { name: manifest.name, mcpUrl: manifest.mcp_url },
    result: "success",
  });

  return { agent: toRegisteredAgent(agentRow), secret };
}

export async function listAgents(db: Database): Promise<RegisteredAgent[]> {
  const rows = await db.select().from(agents).orderBy(agents.createdAt);
  return rows.map(toRegisteredAgent);
}

/** For the agent detail page — never exposes the secret, unlike loadAgentWithSecret(). */
export async function getAgent(db: Database, agentId: string): Promise<RegisteredAgent | null> {
  const [row] = await db.select().from(agents).where(eq(agents.agentId, agentId)).limit(1);
  return row ? toRegisteredAgent(row) : null;
}

/** Exported for the /api/events route, which needs the same agent+secret lookup to verify inbound event signatures. */
export async function loadAgentWithSecret(db: Database, agentId: string) {
  const [row] = await db
    .select({
      id: agents.id,
      agentId: agents.agentId,
      mcpUrl: agents.mcpUrl,
      manifest: agents.manifest,
      status: agents.status,
      encryptedSecret: agentCredentials.encryptedSecret,
    })
    .from(agents)
    .innerJoin(agentCredentials, eq(agentCredentials.agentId, agents.id))
    .where(eq(agents.agentId, agentId))
    .limit(1);
  if (!row) throw new AgentNotFoundError(`No registered agent "${agentId}"`);
  return { ...row, secret: decryptSecret(row.encryptedSecret) };
}

/** Internal — Kimberly mints her own token right before each outbound call; nothing external ever requests one. */
export async function getAgentAccessToken(db: Database, agentId: string): Promise<string> {
  const { secret } = await loadAgentWithSecret(db, agentId);
  return createAccessToken({ agentId, secret });
}

/**
 * The only path the chat brain is allowed to use to call out to an agent.
 * Refuses anything that isn't declared read-tier in the agent's own
 * manifest — defense in depth on top of the agent's own tier enforcement,
 * since act/approve tiers stay off for chat in this phase.
 */
export async function callAgentReadTool(
  db: Database,
  agentId: string,
  toolName: string,
  input?: Record<string, unknown>,
): Promise<unknown> {
  const row = await loadAgentWithSecret(db, agentId);
  const manifest = AgentManifestSchema.parse(row.manifest);
  const tool = manifest.tools.find((candidate) => candidate.name === toolName);
  if (!tool || tool.tier !== "read") {
    throw new AgentToolTierError(`"${toolName}" is not a read-tier tool for agent "${agentId}"`);
  }
  return callAgentTool({ mcpUrl: row.mcpUrl, agentId, secret: row.secret, toolName, input });
}

export const MANAGEMENT_TOOLS = ["agent.pause", "agent.resume", "agent.kill"] as const;
export type ManagementTool = (typeof MANAGEMENT_TOOLS)[number];

const STATUS_AFTER_MANAGEMENT_TOOL: Record<ManagementTool, AgentStatus> = {
  "agent.pause": "paused",
  "agent.resume": "online",
  "agent.kill": "killed",
};

/**
 * Pause/Resume/Kill, reached only via the owner-clicked control-panel
 * buttons — never through the read-only chat path above.
 */
export async function callAgentManagementTool(
  db: Database,
  params: { agentId: string; tool: ManagementTool; actorUserId: string; tenantId: string },
): Promise<RegisteredAgent> {
  const row = await loadAgentWithSecret(db, params.agentId);
  await callAgentTool({
    mcpUrl: row.mcpUrl,
    agentId: params.agentId,
    secret: row.secret,
    toolName: params.tool,
  });

  const [updated] = await db
    .update(agents)
    .set({ status: STATUS_AFTER_MANAGEMENT_TOOL[params.tool], updatedAt: new Date() })
    .where(eq(agents.id, row.id))
    .returning();
  if (!updated) throw new Error("Failed to update agent status");

  await writeAudit(db, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    action: params.tool,
    target: `agent:${params.agentId}`,
    result: "success",
  });

  return toRegisteredAgent(updated);
}

export interface HealthCheckResult {
  ok: boolean;
  status?: "ok" | "degraded" | "down" | null;
  errorMessage?: string | null;
}

/**
 * Records one health-check attempt and flips agents.status to 'down' after
 * two consecutive failures, per docs/kimberly-agent-spec.md. Never overrides
 * a 'paused' or 'killed' status — those only change via an owner action.
 * The real phone/critical alert on the down-transition is a placeholder.
 */
export async function recordHealthCheck(
  db: Database,
  agentId: string,
  result: HealthCheckResult,
): Promise<void> {
  const [agentRow] = await db.select().from(agents).where(eq(agents.agentId, agentId)).limit(1);
  if (!agentRow) throw new AgentNotFoundError(`No registered agent "${agentId}"`);

  await db.insert(agentHealthChecks).values({
    agentId: agentRow.id,
    ok: result.ok,
    status: result.status ?? null,
    errorMessage: result.errorMessage ?? null,
  });

  if (agentRow.status === "paused" || agentRow.status === "killed") return;

  if (!result.ok) {
    const recentChecks = await db
      .select({ ok: agentHealthChecks.ok })
      .from(agentHealthChecks)
      .where(eq(agentHealthChecks.agentId, agentRow.id))
      .orderBy(desc(agentHealthChecks.checkedAt))
      .limit(2);
    const twoConsecutiveFailures = recentChecks.length === 2 && recentChecks.every((check) => !check.ok);

    if (twoConsecutiveFailures && agentRow.status !== "down") {
      await db.update(agents).set({ status: "down", updatedAt: new Date() }).where(eq(agents.id, agentRow.id));
      // TODO(alerting): wire up a real critical alert (SMS/phone/push) here.
      // No audit_log entry: audit_log is tenant-scoped (RLS) and this is an
      // autonomous infrastructure transition with no acting tenant, same
      // reasoning as agents/agent_credentials/agent_health_checks having no
      // tenantId at all (see docs/reviews/phase-4b.md). The agent_health_checks
      // row just inserted, plus this status flip, is the record of what happened.
    }
  } else if (agentRow.status === "down" || agentRow.status === "registered") {
    await db.update(agents).set({ status: "online", updatedAt: new Date() }).where(eq(agents.id, agentRow.id));
  }
}
