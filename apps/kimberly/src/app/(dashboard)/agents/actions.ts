"use server";

import { auth } from "@clerk/nextjs/server";
import {
  type CurrentUser,
  ForbiddenError,
  MfaRequiredError,
  requireRole,
  requireVerifiedSecondFactor,
  UnauthenticatedError,
} from "@kimberly/auth";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  AgentAlreadyRegisteredError,
  AgentNotFoundError,
  callAgentManagementTool,
  registerAgent,
  type ManagementTool,
} from "@/brain/agents";
import { db } from "@/lib/db";

async function requireOwnerOrAdmin(): Promise<CurrentUser | null> {
  const { userId, sessionClaims } = await auth();
  try {
    requireVerifiedSecondFactor(sessionClaims);
    return await requireRole(db, userId, ["owner", "admin"]);
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError || err instanceof MfaRequiredError) {
      return null;
    }
    throw err;
  }
}

export type RegisterAgentResult = { ok: true; agentId: string; secret: string } | { ok: false; error: string };

const registerAgentInput = z.object({ manifestJson: z.string().min(1) });

/**
 * Pastes a kimberly.agent.json manifest. The returned secret is shown to the
 * owner exactly once — registerAgent() never stores or returns it again.
 */
export async function registerAgentAction(formData: FormData): Promise<RegisterAgentResult> {
  const actor = await requireOwnerOrAdmin();
  if (!actor) return { ok: false, error: "Not permitted." };

  const parsedInput = registerAgentInput.safeParse({ manifestJson: formData.get("manifestJson") });
  if (!parsedInput.success) {
    return { ok: false, error: "Paste the agent's kimberly.agent.json manifest." };
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(parsedInput.data.manifestJson);
  } catch {
    return { ok: false, error: "That isn't valid JSON." };
  }

  try {
    const { agent, secret } = await registerAgent(db, {
      manifest,
      actorUserId: actor.id,
      tenantId: actor.tenantId,
    });
    revalidatePath("/agents");
    return { ok: true, agentId: agent.agentId, secret };
  } catch (err) {
    if (err instanceof AgentAlreadyRegisteredError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof z.ZodError) {
      return { ok: false, error: "That manifest doesn't match the expected agent contract." };
    }
    throw err;
  }
}

export type ManagementActionResult = { ok: true } | { ok: false; error: string };

const managementActionInput = z.object({ agentId: z.string().min(1) });

async function runManagementAction(formData: FormData, tool: ManagementTool): Promise<ManagementActionResult> {
  const actor = await requireOwnerOrAdmin();
  if (!actor) return { ok: false, error: "Not permitted." };

  const parsedInput = managementActionInput.safeParse({ agentId: formData.get("agentId") });
  if (!parsedInput.success) {
    return { ok: false, error: "Missing agent id." };
  }

  try {
    await callAgentManagementTool(db, {
      agentId: parsedInput.data.agentId,
      tool,
      actorUserId: actor.id,
      tenantId: actor.tenantId,
    });
  } catch (err) {
    if (err instanceof AgentNotFoundError) {
      return { ok: false, error: err.message };
    }
    return { ok: false, error: err instanceof Error ? err.message : "The agent rejected the request." };
  }

  revalidatePath("/agents");
  revalidatePath(`/agents/${parsedInput.data.agentId}`);
  return { ok: true };
}

export async function pauseAgentAction(formData: FormData): Promise<ManagementActionResult> {
  return runManagementAction(formData, "agent.pause");
}

export async function resumeAgentAction(formData: FormData): Promise<ManagementActionResult> {
  return runManagementAction(formData, "agent.resume");
}

export async function killAgentAction(formData: FormData): Promise<ManagementActionResult> {
  return runManagementAction(formData, "agent.kill");
}
