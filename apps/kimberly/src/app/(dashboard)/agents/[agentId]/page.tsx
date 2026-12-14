import { agentHealthChecks, events, withTenant } from "@kimberly/db";
import { desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { getAgent } from "@/brain/agents";
import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { ControlPanel } from "./control-panel";

const SEVERITY_STYLES: Record<string, string> = {
  info: "bg-slate-100 text-slate-600",
  warning: "bg-amber-100 text-amber-700",
  error: "bg-red-100 text-red-700",
  critical: "bg-red-200 text-red-900",
};

export default async function AgentDetailPage({
  params,
}: {
  params: Promise<{ agentId: string }>;
}) {
  const { agentId } = await params;
  const user = await getCurrentUserOrRedirect(["owner", "admin"]);

  const agent = await getAgent(db, agentId);
  if (!agent) notFound();

  const healthChecks = await db
    .select()
    .from(agentHealthChecks)
    .where(eq(agentHealthChecks.agentId, agent.id))
    .orderBy(desc(agentHealthChecks.checkedAt))
    .limit(10);

  const recentEvents = await withTenant(db, user.tenantId, (tx) =>
    tx
      .select()
      .from(events)
      .where(eq(events.agentId, agent.id))
      .orderBy(desc(events.createdAt))
      .limit(20),
  );

  return (
    <div>
      <h1 className="text-2xl font-semibold">{agent.name}</h1>
      <p className="mt-1 font-mono text-sm text-slate-500">{agent.agentId}</p>
      <p className="mt-2 text-sm text-slate-500">
        Status: <span className="font-medium text-slate-900">{agent.status}</span> · MCP URL:{" "}
        <span className="font-mono">{agent.mcpUrl}</span>
      </p>

      <ControlPanel agentId={agent.agentId} status={agent.status} />

      <h2 className="mt-8 text-lg font-semibold">Recent health checks</h2>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th className="py-2 pr-4">When</th>
            <th className="py-2 pr-4">OK</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2 pr-4">Error</th>
          </tr>
        </thead>
        <tbody>
          {healthChecks.map((check) => (
            <tr key={check.id} className="border-b border-slate-100">
              <td className="py-2 pr-4">{check.checkedAt.toISOString()}</td>
              <td className="py-2 pr-4">{check.ok ? "yes" : "no"}</td>
              <td className="py-2 pr-4">{check.status ?? "—"}</td>
              <td className="py-2 pr-4">{check.errorMessage ?? "—"}</td>
            </tr>
          ))}
          {healthChecks.length === 0 && (
            <tr>
              <td colSpan={4} className="py-4 text-slate-500">
                No health checks recorded yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <h2 className="mt-8 text-lg font-semibold">Recent events</h2>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th className="py-2 pr-4">When</th>
            <th className="py-2 pr-4">Type</th>
            <th className="py-2 pr-4">Severity</th>
            <th className="py-2 pr-4">Summary</th>
          </tr>
        </thead>
        <tbody>
          {recentEvents.map((event) => (
            <tr key={event.id} className="border-b border-slate-100">
              <td className="py-2 pr-4">{event.occurredAt.toISOString()}</td>
              <td className="py-2 pr-4">{event.type}</td>
              <td className="py-2 pr-4">
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${SEVERITY_STYLES[event.severity] ?? "bg-slate-100 text-slate-600"}`}>
                  {event.severity}
                </span>
              </td>
              <td className="py-2 pr-4">{event.summary}</td>
            </tr>
          ))}
          {recentEvents.length === 0 && (
            <tr>
              <td colSpan={4} className="py-4 text-slate-500">
                No events reported yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
