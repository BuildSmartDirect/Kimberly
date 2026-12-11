"use client";

import { useActionState } from "react";

import { createMemoryAction, type ActionResult } from "./actions";

const KINDS = ["fact", "rule", "decision", "preference"] as const;

export function AddMemoryForm() {
  const [state, formAction, pending] = useActionState(
    async (_prev: ActionResult | null, formData: FormData) => createMemoryAction(formData),
    null,
  );

  return (
    <form action={formAction} className="mt-4 flex max-w-xl flex-col gap-2">
      <label htmlFor="kind" className="text-sm font-medium text-slate-700">
        Kind
      </label>
      <select id="kind" name="kind" defaultValue="fact" className="rounded border border-slate-300 px-3 py-2 text-sm">
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {kind}
          </option>
        ))}
      </select>
      <label htmlFor="content" className="text-sm font-medium text-slate-700">
        Content
      </label>
      <textarea
        id="content"
        name="content"
        rows={2}
        placeholder="e.g. Always add 5% waste on rebar quotes"
        className="rounded border border-slate-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Saving…" : "Add memory"}
      </button>
      {state && (state.ok ? <p className="text-sm text-green-600">Saved.</p> : <p className="text-sm text-red-600">{state.error}</p>)}
    </form>
  );
}
