"use client";

import { useActionState } from "react";

import { updateBusinessInfoAction, type UpdateBusinessInfoResult } from "./actions";

export function BusinessInfoForm({
  currentName,
  currentContent,
}: {
  currentName: string;
  currentContent: string;
}) {
  const [state, formAction, pending] = useActionState(
    async (_prev: UpdateBusinessInfoResult | null, formData: FormData) => updateBusinessInfoAction(formData),
    null,
  );

  return (
    <form action={formAction} className="mt-4 flex max-w-xl flex-col gap-2">
      <label htmlFor="name" className="text-sm font-medium text-slate-700">
        Tenant name
      </label>
      <input
        id="name"
        name="name"
        defaultValue={currentName}
        className="rounded border border-slate-300 px-3 py-2 text-sm"
      />

      <label htmlFor="content" className="mt-2 text-sm font-medium text-slate-700">
        About the owner and their businesses
      </label>
      <textarea
        id="content"
        name="content"
        rows={8}
        defaultValue={currentContent}
        placeholder="Build Smart Direct, Jaden, the IoT platform, how you like answers…"
        className="rounded border border-slate-300 px-3 py-2 text-sm"
      />

      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      {state && (state.ok ? <p className="text-sm text-green-600">Saved.</p> : <p className="text-sm text-red-600">{state.error}</p>)}
    </form>
  );
}
