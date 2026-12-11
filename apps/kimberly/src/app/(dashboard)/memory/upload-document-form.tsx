"use client";

import { useRef, useState } from "react";

import { uploadDocumentAction, type ActionResult } from "./actions";

export function UploadDocumentForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setResult(null);
    const outcome = await uploadDocumentAction(formData);
    setPending(false);
    setResult(outcome);
    if (outcome.ok) {
      formRef.current?.reset();
    }
  }

  return (
    <form ref={formRef} action={handleSubmit} className="mt-4 flex max-w-xl flex-col gap-2">
      <label htmlFor="file" className="text-sm font-medium text-slate-700">
        Upload a document (PDF, DOCX, TXT, or MD — up to 20 MB)
      </label>
      <input id="file" name="file" type="file" accept=".pdf,.docx,.txt,.md" className="text-sm" />
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
      >
        {pending ? "Processing…" : "Upload"}
      </button>
      {result && (result.ok ? <p className="text-sm text-green-600">Uploaded.</p> : <p className="text-sm text-red-600">{result.error}</p>)}
    </form>
  );
}
