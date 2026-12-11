import Link from "next/link";

import { listAgents } from "@/brain/agents";
import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { RegisterAgentForm } from "./register-agent-form";

const STATUS_STYLES: Record<string, string> = {
  registered: "bg-slate-100 text-slate-600",
  online: "bg-green-100 text-green-700",
  down: "bg-red-100 text-red-700",
  paused: "bg-amber-100 text-amber-700",
  killed: "bg-slate-200 text-slate-500",
};

export default async function AgentsPage() {
  await getCurrentUserOrRedirect(["owner", "admin"]);
  const agentRows = await listAgents(db);

  return (
    <div>
      <h1 className="text-2xl font-semibold">Agents</h1>
      <p className="mt-2 text-slate-500">Every AI agent that reports to Kimberly.</p>

      <table className="mt-6 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th className="py-2 pr-4">Name</th>
            <th className="py-2 pr-4">Agent ID</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2 pr-4">Registered</th>
          </tr>
        </thead>
        <tbody>
          {agentRows.map((agent) => (
            <tr key={agent.id} className="border-b border-slate-100">
              <td className="py-2 pr-4">
                <Link href={`/agents/${agent.agentId}`} className="font-medium text-slate-900 hover:underline">
                  {agent.name}
                </Link>
              </td>
              <td className="py-2 pr-4 font-mono text-xs">{agent.agentId}</td>
              <td className="py-2 pr-4">
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[agent.status] ?? "bg-slate-100 text-slate-600"}`}>
                  {agent.status}
                </span>
              </td>
              <td className="py-2 pr-4">{agent.createdAt.toISOString()}</td>
            </tr>
          ))}
          {agentRows.length === 0 && (
            <tr>
              <td colSpan={4} className="py-4 text-slate-500">
                No agents registered yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <RegisterAgentForm />
    </div>
  );
}
