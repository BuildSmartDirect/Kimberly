"use client";

import { useState } from "react";

import { registerAgentAction } from "./actions";

export function RegisterAgentForm() {
  const [secretResult, setSecretResult] = useState<{ agentId: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function action(formData: FormData) {
    setPending(true);
    setError(null);
    setSecretResult(null);
    const result = await registerAgentAction(formData);
    setPending(false);
    if (result.ok) {
      setSecretResult({ agentId: result.agentId, secret: result.secret });
    } else {
      setError(result.error);
    }
  }

  return (
    <div className="mt-6 max-w-xl">
      <h2 className="text-lg font-semibold">Register a new agent</h2>
      <p className="mt-1 text-sm text-slate-500">Paste the agent&apos;s kimberly.agent.json manifest.</p>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <textarea
          name="manifestJson"
          rows={8}
          placeholder='{"id": "jaden", "name": "Jaden", "mcp_url": "...", ...}'
          className="rounded border border-slate-300 px-3 py-2 font-mono text-xs"
        />
        <button
          type="submit"
          disabled={pending}
          className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          {pending ? "Registering…" : "Register agent"}
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {secretResult && (
        <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium text-amber-900">
            Agent &quot;{secretResult.agentId}&quot; registered. Copy this secret now — it won&apos;t be shown again.
          </p>
          <code className="mt-1 block break-all rounded bg-white p-2 text-xs">{secretResult.secret}</code>
        </div>
      )}
    </div>
  );
}
