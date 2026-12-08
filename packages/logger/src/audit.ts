import type { Database } from "@kimberly/db";
import { auditLog, withTenant } from "@kimberly/db";

export type AuditEntry = {
  tenantId: string;
  actorUserId?: string | null;
  action: string;
  target?: string | null;
  /** Caller-sanitized summary only — never a raw request body or a secret. */
  inputsSummary?: Record<string, unknown> | null;
  result: "success" | "failure" | "denied";
  approvalId?: string | null;
  ip?: string | null;
};

/** Inserts one append-only audit_log row, scoped to the entry's tenant for RLS. */
export async function writeAudit(db: Database, entry: AuditEntry): Promise<void> {
  await withTenant(db, entry.tenantId, async (tx) => {
    await tx.insert(auditLog).values({
      tenantId: entry.tenantId,
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      target: entry.target ?? null,
      inputsSummary: entry.inputsSummary ?? null,
      result: entry.result,
      approvalId: entry.approvalId ?? null,
      ip: entry.ip ?? null,
    });
  });
}
