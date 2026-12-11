"use client";

import { DefaultChatTransport, type UIMessage } from "ai";
import { useChat } from "@ai-sdk/react";
import { useState } from "react";

import { acceptProposedMemoryAction } from "../memory/actions";

function textOf(message: UIMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

type ProposedMemoryPart = {
  toolCallId: string;
  input?: { kind: string; content: string };
};

function isProposedMemoryPart(part: UIMessage["parts"][number]): boolean {
  return part.type === "tool-propose_memory";
}

function ProposedMemoryCard({ part }: { part: ProposedMemoryPart }) {
  const [status, setStatus] = useState<"pending" | "accepted" | "rejected" | "error">("pending");

  if (!part.input || status === "rejected") return null;

  if (status === "accepted") {
    return <p className="text-sm text-green-600">Saved to Memory.</p>;
  }

  return (
    <div className="max-w-prose rounded border border-slate-200 bg-slate-50 p-3 text-sm">
      <p className="text-slate-700">
        Kimberly suggests remembering this <span className="font-medium">{part.input.kind}</span>:
      </p>
      <p className="mt-1 italic text-slate-900">&ldquo;{part.input.content}&rdquo;</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={async () => {
            const result = await acceptProposedMemoryAction({
              kind: part.input!.kind,
              content: part.input!.content,
            });
            setStatus(result.ok ? "accepted" : "error");
          }}
          className="rounded bg-slate-900 px-3 py-1 text-xs text-white"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => setStatus("rejected")}
          className="rounded border border-slate-300 px-3 py-1 text-xs text-slate-700"
        >
          Reject
        </button>
      </div>
      {status === "error" && <p className="mt-1 text-xs text-red-600">Couldn&apos;t save that — try again.</p>}
    </div>
  );
}

export function ChatClient({
  conversationId,
  initialMessages,
}: {
  conversationId: string;
  initialMessages: UIMessage[];
}) {
  const [input, setInput] = useState("");

  const { messages, sendMessage, status } = useChat({
    id: conversationId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages: allMessages }) => ({
        body: { conversationId, message: allMessages[allMessages.length - 1] },
      }),
    }),
  });

  const isStreaming = status === "submitted" || status === "streaming";

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto pb-4">
        {messages.map((message) => (
          <div
            key={message.id}
            className={message.role === "user" ? "text-right" : "text-left"}
          >
            <span
              className={`inline-block max-w-prose rounded px-3 py-2 text-sm whitespace-pre-wrap ${
                message.role === "user" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-900"
              }`}
            >
              {textOf(message)}
            </span>
            {message.parts.filter(isProposedMemoryPart).map((part) => {
              const toolPart = part as unknown as ProposedMemoryPart;
              return (
                <div key={toolPart.toolCallId} className="mt-2">
                  <ProposedMemoryCard part={toolPart} />
                </div>
              );
            })}
          </div>
        ))}
        {isStreaming && <p className="text-sm text-slate-400">Kimberly is thinking…</p>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim()) return;
          sendMessage({ text: input });
          setInput("");
        }}
        className="flex gap-2 border-t border-slate-200 pt-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Message Kimberly…"
          className="flex-1 rounded border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={isStreaming}
          className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
