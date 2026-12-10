"use client";

import { useActionState } from "react";

import { AVAILABLE_MODELS, DEFAULT_MODEL } from "@/brain/models";

import { updateModelAction, type UpdateModelResult } from "./actions";

export function ModelPickerForm({ currentModel }: { currentModel: string | null }) {
  const [state, formAction, pending] = useActionState(
    async (_prev: UpdateModelResult | null, formData: FormData) => updateModelAction(formData),
    null,
  );

  return (
    <form action={formAction} className="mt-4 flex max-w-sm flex-col gap-2">
      <label htmlFor="model" className="text-sm font-medium text-slate-700">
        AI model
      </label>
      <select
        id="model"
        name="model"
        defaultValue={currentModel ?? DEFAULT_MODEL}
        className="rounded border border-slate-300 px-3 py-2 text-sm"
      >
        {AVAILABLE_MODELS.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </select>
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
