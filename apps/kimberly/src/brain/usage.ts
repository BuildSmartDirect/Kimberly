import "server-only";

import type { Database } from "@kimberly/db";
import { messages, withTenant } from "@kimberly/db";
import { and, gte, sql } from "drizzle-orm";

const OWNER_TIME_ZONE = "America/Denver";

/**
 * Start of "this month" in the owner's time zone, expressed as a UTC Date for
 * the query. Intl.DateTimeFormat avoids pulling in a timezone library; this
 * can be off by a few hours right at the midnight boundary on the 1st, which
 * is an accepted simplification for a cost dashboard figure.
 */
function startOfCurrentMonth(now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: OWNER_TIME_ZONE,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);

  return new Date(Date.UTC(year, month - 1, 1));
}

export async function getMonthlySpendCents(
  db: Database,
  tenantId: string,
  now: Date = new Date(),
): Promise<number> {
  const monthStart = startOfCurrentMonth(now);

  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ total: sql<number>`coalesce(sum(${messages.costCents}), 0)` })
      .from(messages)
      .where(and(gte(messages.createdAt, monthStart))),
  );

  return Number(row?.total ?? 0);
}
