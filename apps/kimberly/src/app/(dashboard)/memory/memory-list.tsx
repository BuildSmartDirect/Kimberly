"use client";

import { useState } from "react";

import { deleteMemoryAction, setMemoryActiveAction, updateMemoryAction } from "./actions";

export type MemoryRow = {
  id: string;
  kind: string;
  content: string;
  active: boolean;
};

function MemoryRowItem({ memory }: { memory: MemoryRow }) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const formData = new FormData();
    formData.set("memoryId", memory.id);
    formData.set("content", content);
    const result = await updateMemoryAction(formData);
    setBusy(false);
    if (result.ok) {
      setEditing(false);
    } else {
      setError(result.error);
    }
  }

  async function toggleActive() {
    setError(null);
    const result = await setMemoryActiveAction(memory.id, !memory.active);
    if (!result.ok) setError(result.error);
  }

  async function remove() {
    setError(null);
    const result = await deleteMemoryAction(memory.id);
    if (!result.ok) setError(result.error);
  }

  return (
    <li className={`rounded border border-slate-200 p-3 text-sm ${memory.active ? "" : "opacity-50"}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{memory.kind}</span>
        <div className="flex gap-2 text-xs">
          {editing ? (
            <>
              <button type="button" onClick={save} disabled={busy} className="text-slate-900 underline">
                {busy ? "Saving…" : "Save"}
              </button>
              <button type="button" onClick={() => setEditing(false)} className="text-slate-500 underline">
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setEditing(true)} className="text-slate-500 underline">
                Edit
              </button>
              <button type="button" onClick={toggleActive} className="text-slate-500 underline">
                {memory.active ? "Deactivate" : "Activate"}
              </button>
              <button type="button" onClick={remove} className="text-red-600 underline">
                Delete
              </button>
            </>
          )}
        </div>
      </div>
      {editing ? (
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={2}
          className="mt-2 w-full rounded border border-slate-300 px-2 py-1 text-sm"
        />
      ) : (
        <p className="mt-2 text-slate-900">{memory.content}</p>
      )}
      {error && <p className="mt-2 text-red-600">{error}</p>}
    </li>
  );
}

const KIND_FILTERS = ["all", "fact", "rule", "decision", "preference"] as const;

export function MemoryList({ memories }: { memories: MemoryRow[] }) {
  const [kindFilter, setKindFilter] = useState<(typeof KIND_FILTERS)[number]>("all");
  const [search, setSearch] = useState("");

  if (memories.length === 0) {
    return <p className="mt-4 text-sm text-slate-500">No memories yet.</p>;
  }

  const filtered = memories.filter((memory) => {
    if (kindFilter !== "all" && memory.kind !== kindFilter) return false;
    if (search.trim() && !memory.content.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mt-4">
      <div className="flex gap-2">
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as (typeof KIND_FILTERS)[number])}
          className="rounded border border-slate-300 px-2 py-1 text-sm"
        >
          {KIND_FILTERS.map((kind) => (
            <option key={kind} value={kind}>
              {kind === "all" ? "All kinds" : kind}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search memories…"
          className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
        />
      </div>
      {filtered.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No memories match that filter.</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-2">
          {filtered.map((memory) => (
            <MemoryRowItem key={memory.id} memory={memory} />
          ))}
        </ul>
      )}
    </div>
  );
}
