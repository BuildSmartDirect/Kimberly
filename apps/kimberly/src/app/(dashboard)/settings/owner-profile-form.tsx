"use client";

import { useActionState } from "react";

import { updateOwnerProfileAction, type UpdateOwnerProfileResult } from "./actions";

const initialState: UpdateOwnerProfileResult = { ok: true };

export function OwnerProfileForm({ currentContent }: { currentContent: string }) {
  const [state, formAction, pending] = useActionState(
    async (_prev: UpdateOwnerProfileResult, formData: FormData) => updateOwnerProfileAction(formData),
    initialState,
  );

  return (
    <form action={formAction} className="mt-4 flex max-w-xl flex-col gap-2">
      <label htmlFor="content" className="text-sm font-medium text-slate-700">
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
      {!state.ok && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
