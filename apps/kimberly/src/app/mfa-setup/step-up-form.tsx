"use client";

import { useActionState, useState } from "react";

import { verifyRecoveryCodeAction, verifyTotpStepUpAction, type VerifyStepUpResult } from "./actions";

export function StepUpForm() {
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const action = useRecoveryCode ? verifyRecoveryCodeAction : verifyTotpStepUpAction;

  const [state, formAction, pending] = useActionState(
    async (_prev: VerifyStepUpResult | null, formData: FormData) => action(formData),
    null,
  );

  if (state?.ok) {
    if (typeof window !== "undefined") window.location.href = "/dashboard";
    return <p className="text-sm text-slate-500">Verified — redirecting…</p>;
  }

  return (
    <form action={formAction} className="flex flex-col items-center gap-2">
      <input
        name="code"
        inputMode={useRecoveryCode ? "text" : "numeric"}
        autoComplete="one-time-code"
        placeholder={useRecoveryCode ? "Recovery code" : "6-digit code"}
        className="w-48 rounded border border-slate-300 px-3 py-2 text-center text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Checking…" : "Verify"}
      </button>
      {state && !state.ok && <p className="text-sm text-red-600">{state.error}</p>}
      <button
        type="button"
        onClick={() => setUseRecoveryCode((v) => !v)}
        className="mt-2 text-xs text-slate-500 underline"
      >
        {useRecoveryCode ? "Use my authenticator app instead" : "Use a recovery code instead"}
      </button>
    </form>
  );
}
