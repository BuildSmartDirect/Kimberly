import { getCurrentUser } from "@kimberly/auth";
import { writeAudit } from "@kimberly/logger";
import { Webhook } from "svix";
import { z } from "zod";

import { db } from "@/lib/db";
import { env } from "@/lib/env";

const sessionCreatedEvent = z.object({
  type: z.literal("session.created"),
  data: z.object({
    user_id: z.string(),
  }),
});

/**
 * Clerk has no "sign-in" API we call ourselves — this webhook is how a
 * sign-in becomes an audit_log row. Verified with svix so only Clerk can
 * trigger it; unprovisioned Clerk users (no `users` row yet) are ignored
 * rather than audited, since there's no tenant to attribute the row to.
 */
export async function POST(request: Request): Promise<Response> {
  const payload = await request.text();
  const headers = {
    "svix-id": request.headers.get("svix-id") ?? "",
    "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
    "svix-signature": request.headers.get("svix-signature") ?? "",
  };

  let event: unknown;
  try {
    event = new Webhook(env.CLERK_WEBHOOK_SECRET).verify(payload, headers);
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }

  const parsed = sessionCreatedEvent.safeParse(event);
  if (!parsed.success) {
    // Not a session.created event (or a shape we don't act on) — ack and ignore.
    return new Response(null, { status: 200 });
  }

  const user = await getCurrentUser(db, parsed.data.data.user_id);
  if (user) {
    await writeAudit(db, {
      tenantId: user.tenantId,
      actorUserId: user.id,
      action: "user.sign_in",
      result: "success",
    });
  }

  return new Response(null, { status: 200 });
}
