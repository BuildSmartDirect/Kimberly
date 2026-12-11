"use client";

import { useState } from "react";

import { killAgentAction, pauseAgentAction, resumeAgentAction, type ManagementActionResult } from "../actions";

export function ControlPanel({ agentId, status }: { agentId: string; status: string }) {
  const [pending, setPending] = useState<"pause" | "resume" | "kill" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: "pause" | "resume" | "kill", fn: (formData: FormData) => Promise<ManagementActionResult>) {
    setPending(action);
    setError(null);
    const formData = new FormData();
    formData.set("agentId", agentId);
    const result = await fn(formData);
    setPending(null);
    if (!result.ok) setError(result.error);
  }

  const isPaused = status === "paused";
  const isKilled = status === "killed";

  return (
    <div className="mt-4 flex items-center gap-2">
      <button
        type="button"
        disabled={pending !== null || isPaused || isKilled}
        onClick={() => run("pause", pauseAgentAction)}
        className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50"
      >
        {pending === "pause" ? "Pausing…" : "Pause"}
      </button>
      <button
        type="button"
        disabled={pending !== null || !isPaused}
        onClick={() => run("resume", resumeAgentAction)}
        className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50"
      >
        {pending === "resume" ? "Resuming…" : "Resume"}
      </button>
      <button
        type="button"
        disabled={pending !== null || isKilled}
        onClick={() => run("kill", killAgentAction)}
        className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50"
      >
        {pending === "kill" ? "Killing…" : "Kill"}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
