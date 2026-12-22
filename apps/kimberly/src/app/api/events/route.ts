import { agents, events, tenants, withTenant } from "@kimberly/db";
import { EventEnvelopeSchema, verifyEventSignature } from "@kimberly/sdk";
import { eq } from "drizzle-orm";

import { AgentNotFoundError, loadAgentWithSecret } from "@/brain/agents";
import { db } from "@/lib/db";

/**
 * Agent -> Kimberly events. Verified with the same shared secret used for
 * Kimberly -> Agent access tokens (see docs/kimberly-agent-spec.md and
 * packages/sdk/src/event-signing.ts for why the signature covers the
 * timestamp together with the raw body, not the body alone).
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get("x-kimberly-signature");
  const timestamp = request.headers.get("x-kimberly-timestamp");
  if (!signature || !timestamp) {
    return new Response("Missing signature headers.", { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON body.", { status: 400 });
  }

  const parsed = EventEnvelopeSchema.safeParse(json);
  if (!parsed.success) {
    return new Response("Invalid event envelope.", { status: 400 });
  }
  const envelope = parsed.data;

  let agent;
  try {
    agent = await loadAgentWithSecret(db, envelope.agent_id);
  } catch (err) {
    if (err instanceof AgentNotFoundError) {
      return new Response("Unknown agent.", { status: 401 });
    }
    throw err;
  }

  const verified = verifyEventSignature({ rawBody, signature, timestamp, secret: agent.secret });
  if (!verified) {
    return new Response("Invalid or expired signature.", { status: 401 });
  }

  const costCents = envelope.cost_usd !== undefined ? Math.round(envelope.cost_usd * 100) : null;

  // The tenant-existence check has to run with app.current_tenant_id already
  // set to the candidate tenant_id: tenants' own RLS policy only lets a row
  // through when it matches that GUC, so a plain pre-check against the
  // unscoped `db` always comes back empty, "unknown," even for a real tenant.
  // Checking inside the same withTenant() block the insert already uses
  // doesn't weaken isolation — it's only ever confirming the one ID already
  // present in this signed, verified request.
  const result = await withTenant(db, envelope.tenant_id, async (tx) => {
    const [tenantRow] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, envelope.tenant_id)).limit(1);
    if (!tenantRow) return { unknownTenant: true as const };

    const inserted = await tx
      .insert(events)
      .values({
        tenantId: envelope.tenant_id,
        eventId: envelope.event_id,
        agentId: agent.id,
        type: envelope.type,
        severity: envelope.severity,
        occurredAt: new Date(envelope.occurred_at),
        summary: envelope.summary,
        data: envelope.data,
        costCents,
      })
      .onConflictDoNothing({ target: events.eventId })
      .returning({ id: events.id });
    return { unknownTenant: false as const, inserted };
  });

  if (result.unknownTenant) {
    return new Response("Unknown tenant_id.", { status: 400 });
  }
  const isDuplicate = result.inserted.length === 0;

  if (!isDuplicate && envelope.severity === "critical" && agent.status !== "paused" && agent.status !== "killed") {
    await db.update(agents).set({ status: "down", updatedAt: new Date() }).where(eq(agents.id, agent.id));
    // TODO(alerting): wire up a real critical alert (SMS/phone/push) here.
  }

  return Response.json({ ok: true, duplicate: isDuplicate });
}
