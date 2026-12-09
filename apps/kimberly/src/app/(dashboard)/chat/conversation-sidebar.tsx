"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import {
  createConversationAction,
  renameConversationAction,
  setConversationArchivedAction,
} from "./actions";

type Conversation = { id: string; title: string };

export function ConversationSidebar({ conversations }: { conversations: Conversation[] }) {
  const params = useParams<{ conversationId?: string }>();
  const [renamingId, setRenamingId] = useState<string | null>(null);

  return (
    <aside className="w-56 shrink-0 border-r border-slate-200 pr-4">
      <form action={createConversationAction}>
        <button
          type="submit"
          className="mb-3 w-full rounded bg-slate-900 px-3 py-2 text-sm text-white"
        >
          New chat
        </button>
      </form>

      <ul className="flex flex-col gap-1">
        {conversations.map((conversation) => {
          const isActive = params.conversationId === conversation.id;
          const isRenaming = renamingId === conversation.id;

          return (
            <li key={conversation.id} className="group flex items-center gap-1">
              {isRenaming ? (
                <form
                  action={async (formData) => {
                    await renameConversationAction(formData);
                  }}
                  onSubmit={() => setRenamingId(null)}
                  className="flex-1"
                >
                  <input type="hidden" name="conversationId" value={conversation.id} />
                  <input
                    name="title"
                    defaultValue={conversation.title}
                    autoFocus
                    onBlur={(e) => e.currentTarget.form?.requestSubmit()}
                    className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                </form>
              ) : (
                <Link
                  href={`/chat/${conversation.id}`}
                  className={`flex-1 truncate rounded px-2 py-1 text-sm ${
                    isActive ? "bg-slate-100 font-medium" : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {conversation.title}
                </Link>
              )}

              <button
                type="button"
                onClick={() => setRenamingId(conversation.id)}
                className="hidden text-xs text-slate-400 group-hover:inline hover:text-slate-700"
                aria-label="Rename conversation"
              >
                Rename
              </button>
              <form
                action={async (formData) => {
                  await setConversationArchivedAction(formData);
                }}
              >
                <input type="hidden" name="conversationId" value={conversation.id} />
                <input type="hidden" name="archived" value="true" />
                <button
                  type="submit"
                  className="hidden text-xs text-slate-400 group-hover:inline hover:text-red-600"
                  aria-label="Archive conversation"
                >
                  Archive
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
