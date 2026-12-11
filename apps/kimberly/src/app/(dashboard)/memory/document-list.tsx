"use client";

import { useState } from "react";

import { deleteDocumentAction } from "./actions";

export type DocumentRow = {
  id: string;
  fileName: string;
  status: string;
  errorMessage: string | null;
};

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600",
  processing: "bg-blue-100 text-blue-700",
  ready: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
};

function DocumentRowItem({ document }: { document: DocumentRow }) {
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setError(null);
    const result = await deleteDocumentAction(document.id);
    if (!result.ok) setError(result.error);
  }

  return (
    <li className="rounded border border-slate-200 p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <span className="font-medium text-slate-900">{document.fileName}</span>
          <span
            className={`ml-2 rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[document.status] ?? "bg-slate-100 text-slate-600"}`}
          >
            {document.status}
          </span>
        </div>
        <button type="button" onClick={remove} className="text-xs text-red-600 underline">
          Delete
        </button>
      </div>
      {document.status === "failed" && document.errorMessage && (
        <p className="mt-1 text-xs text-red-600">{document.errorMessage}</p>
      )}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </li>
  );
}

export function DocumentList({ documents }: { documents: DocumentRow[] }) {
  if (documents.length === 0) {
    return <p className="mt-4 text-sm text-slate-500">No documents yet.</p>;
  }

  return (
    <ul className="mt-4 flex flex-col gap-2">
      {documents.map((document) => (
        <DocumentRowItem key={document.id} document={document} />
      ))}
    </ul>
  );
}
