"use client";

import { useActionState } from "react";

import { renameTenantAction, type RenameTenantResult } from "./actions";

const initialState: RenameTenantResult = { ok: true };

export function RenameTenantForm({ currentName }: { currentName: string }) {
  const [state, formAction, pending] = useActionState(
    async (_prev: RenameTenantResult, formData: FormData) => renameTenantAction(formData),
    initialState,
  );

  return (
    <form action={formAction} className="mt-4 flex max-w-sm flex-col gap-2">
      <label htmlFor="name" className="text-sm font-medium text-slate-700">
        Tenant name
      </label>
      <input
        id="name"
        name="name"
        defaultValue={currentName}
        className="rounded border border-slate-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      {!state.ok && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
