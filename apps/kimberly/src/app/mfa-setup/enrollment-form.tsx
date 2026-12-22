"use client";

import { useActionState } from "react";

import { confirmMfaEnrollmentAction, type ConfirmEnrollmentResult } from "./actions";

export function EnrollmentForm() {
  const [state, formAction, pending] = useActionState(
    async (_prev: ConfirmEnrollmentResult | null, formData: FormData) => confirmMfaEnrollmentAction(formData),
    null,
  );

  if (state?.ok) {
    return (
      <div className="max-w-md rounded border border-amber-300 bg-amber-50 p-4 text-left">
        <p className="text-sm font-medium text-amber-900">
          Save these recovery codes now — each works once, and this is the only time they&apos;ll be shown.
        </p>
        <ul className="mt-3 grid grid-cols-2 gap-2 font-mono text-sm text-amber-900">
          {state.recoveryCodes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <a href="/dashboard" className="mt-4 inline-block rounded bg-slate-900 px-3 py-2 text-sm text-white">
          I&apos;ve saved these — continue
        </a>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col items-center gap-2">
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="6-digit code"
        className="w-40 rounded border border-slate-300 px-3 py-2 text-center text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Checking…" : "Confirm"}
      </button>
      {state && !state.ok && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
