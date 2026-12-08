import { auditLog, users, withTenant } from "@kimberly/db";
import { and, desc, eq, gte, lte } from "drizzle-orm";

import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

type SearchParams = {
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
};

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await getCurrentUserOrRedirect(["owner", "admin"]);
  const filters = await searchParams;

  const { rows, actors } = await withTenant(db, user.tenantId, async (tx) => {
    const conditions = [eq(auditLog.tenantId, user.tenantId)];
    if (filters.actor) conditions.push(eq(auditLog.actorUserId, filters.actor));
    if (filters.action) conditions.push(eq(auditLog.action, filters.action));
    if (filters.from) conditions.push(gte(auditLog.createdAt, new Date(filters.from)));
    if (filters.to) conditions.push(lte(auditLog.createdAt, new Date(filters.to)));

    const rows = await tx
      .select({
        id: auditLog.id,
        action: auditLog.action,
        target: auditLog.target,
        result: auditLog.result,
        createdAt: auditLog.createdAt,
        actorEmail: users.email,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt))
      .limit(100);

    const actors = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.tenantId, user.tenantId));

    return { rows, actors };
  });

  return (
    <div>
      <h1 className="text-2xl font-semibold">Audit Log</h1>

      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-sm">
          Actor
          <select name="actor" defaultValue={filters.actor ?? ""} className="rounded border border-slate-300 px-2 py-1">
            <option value="">All</option>
            {actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.email}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-sm">
          Action
          <input
            type="text"
            name="action"
            defaultValue={filters.action ?? ""}
            placeholder="e.g. user.sign_in"
            className="rounded border border-slate-300 px-2 py-1"
          />
        </label>
        <label className="flex flex-col text-sm">
          From
          <input type="date" name="from" defaultValue={filters.from ?? ""} className="rounded border border-slate-300 px-2 py-1" />
        </label>
        <label className="flex flex-col text-sm">
          To
          <input type="date" name="to" defaultValue={filters.to ?? ""} className="rounded border border-slate-300 px-2 py-1" />
        </label>
        <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">
          Filter
        </button>
      </form>

      <table className="mt-6 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th className="py-2 pr-4">When</th>
            <th className="py-2 pr-4">Actor</th>
            <th className="py-2 pr-4">Action</th>
            <th className="py-2 pr-4">Target</th>
            <th className="py-2 pr-4">Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100">
              <td className="py-2 pr-4">{row.createdAt.toISOString()}</td>
              <td className="py-2 pr-4">{row.actorEmail ?? "system"}</td>
              <td className="py-2 pr-4">{row.action}</td>
              <td className="py-2 pr-4">{row.target ?? "—"}</td>
              <td className="py-2 pr-4">{row.result}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="py-4 text-slate-500">
                No audit entries match these filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
