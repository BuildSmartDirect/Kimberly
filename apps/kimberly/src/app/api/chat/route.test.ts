import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  conversationRow: undefined as Row | undefined,
  historyRows: [] as Row[],
  ownerProfileRow: undefined as Row | undefined,
  userRow: undefined as Row | undefined,
  insertedMessages: [] as Row[],
  rateLimitAllowed: true,
}));

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));

const { createMemoryMock, extractRememberDirectiveMock } = vi.hoisted(() => ({
  createMemoryMock: vi.fn(() => Promise.resolve({ id: "memory-1" })),
  extractRememberDirectiveMock: vi.fn(() => null as string | null),
}));
vi.mock("@/brain/memories", () => ({
  createMemory: createMemoryMock,
  extractRememberDirective: extractRememberDirectiveMock,
}));

vi.mock("@/lib/env", () => ({ env: { AI_MODEL: undefined } }));

vi.mock("@/lib/rate-limit", () => ({
  checkChatRateLimit: () => Promise.resolve({ allowed: state.rateLimitAllowed }),
}));

vi.mock("@/brain/conversation-summary", () => ({
  getRecentConversationsSummary: () => Promise.resolve(null),
}));

vi.mock("@/brain/memory-retrieval", () => ({
  getRelevantMemories: () => Promise.resolve(null),
}));

vi.mock("@/brain/document-retrieval", () => ({
  getRelevantDocumentChunks: () => Promise.resolve([]),
}));

vi.mock("@/brain/agent-status", () => ({
  getAgentStatusSummary: () => Promise.resolve(null),
}));

const { streamKimberlyReplyMock } = vi.hoisted(() => ({
  streamKimberlyReplyMock: vi.fn(() => Promise.resolve(new Response("ok"))),
}));
vi.mock("@/brain/chat", async () => {
  const actual = await vi.importActual<typeof import("@/brain/chat")>("@/brain/chat");
  return { ...actual, streamKimberlyReply: streamKimberlyReplyMock };
});

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            if (table === schema.users) return Promise.resolve(state.userRow ? [state.userRow] : []);
            if (table === schema.conversations) {
              return Promise.resolve(state.conversationRow ? [state.conversationRow] : []);
            }
            if (table === schema.ownerProfile) {
              return Promise.resolve(state.ownerProfileRow ? [state.ownerProfileRow] : []);
            }
            return Promise.resolve([]);
          },
          orderBy: () => {
            if (table === schema.messages) return Promise.resolve(state.historyRows);
            return Promise.resolve([]);
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        if (table === schema.messages) state.insertedMessages.push(values as Row);
        return {
          returning: () => Promise.resolve(table === schema.messages ? [{ id: "message-1" }] : []),
        };
      },
    }),
  };

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => Promise.resolve(table === schema.users && state.userRow ? [state.userRow] : []),
        }),
      }),
    }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  };

  return { db };
});

const { POST } = await import("./route");

const OWNER_ROW: Row = {
  id: "user-1",
  tenantId: "tenant-1",
  clerkUserId: "clerk-owner",
  email: "owner@x.com",
  role: "owner",
};
const CONVERSATION_ROW: Row = { id: "11111111-1111-1111-1111-111111111111", tenantId: "tenant-1", userId: "user-1" };

function chatRequest(body: unknown): Request {
  return new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify(body) });
}

const VALID_BODY = {
  conversationId: CONVERSATION_ROW.id,
  message: { id: "m1", role: "user", parts: [{ type: "text", text: "Hi Kimberly" }] },
};

beforeEach(() => {
  authMock.mockReset();
  streamKimberlyReplyMock.mockClear();
  createMemoryMock.mockClear();
  extractRememberDirectiveMock.mockReset();
  extractRememberDirectiveMock.mockReturnValue(null);
  state.conversationRow = undefined;
  state.historyRows = [];
  state.ownerProfileRow = undefined;
  state.userRow = undefined;
  state.insertedMessages = [];
  state.rateLimitAllowed = true;
});

describe("POST /api/chat", () => {
  it("returns 401 when unauthenticated", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    const response = await POST(chatRequest(VALID_BODY));

    expect(response.status).toBe(401);
    expect(streamKimberlyReplyMock).not.toHaveBeenCalled();
  });

  it.each(["owner", "admin", "staff", "read_only"])("allows the %s role through to the model call", async (role) => {
    state.userRow = { ...OWNER_ROW, role };
    state.conversationRow = CONVERSATION_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const response = await POST(chatRequest(VALID_BODY));

    expect(response.status).toBe(200);
    expect(streamKimberlyReplyMock).toHaveBeenCalledOnce();
  });

  it("returns 400 on a malformed body", async () => {
    state.userRow = OWNER_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const response = await POST(chatRequest({ conversationId: "not-a-uuid" }));

    expect(response.status).toBe(400);
    expect(streamKimberlyReplyMock).not.toHaveBeenCalled();
  });

  it("returns 429 when rate-limited", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = CONVERSATION_ROW;
    state.rateLimitAllowed = false;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const response = await POST(chatRequest(VALID_BODY));

    expect(response.status).toBe(429);
    expect(streamKimberlyReplyMock).not.toHaveBeenCalled();
  });

  it("returns 404 when the conversation doesn't belong to this user", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = undefined;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const response = await POST(chatRequest(VALID_BODY));

    expect(response.status).toBe(404);
    expect(streamKimberlyReplyMock).not.toHaveBeenCalled();
  });

  it("persists the user's message before calling the model", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = CONVERSATION_ROW;
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    await POST(chatRequest(VALID_BODY));

    expect(state.insertedMessages).toHaveLength(1);
    expect(state.insertedMessages[0]).toMatchObject({ role: "user", content: "Hi Kimberly" });
  });

  it("captures a 'remember ...' message from an owner as a memory", async () => {
    state.userRow = OWNER_ROW;
    state.conversationRow = CONVERSATION_ROW;
    extractRememberDirectiveMock.mockReturnValue("always add 5% waste on rebar quotes");
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const body = {
      ...VALID_BODY,
      message: { id: "m1", role: "user", parts: [{ type: "text", text: "remember: always add 5% waste on rebar quotes" }] },
    };
    await POST(chatRequest(body));

    expect(createMemoryMock).toHaveBeenCalledWith(expect.anything(), {
      tenantId: "tenant-1",
      kind: "rule",
      content: "always add 5% waste on rebar quotes",
      sourceMessageId: "message-1",
      createdByUserId: "user-1",
    });
    expect(streamKimberlyReplyMock).toHaveBeenCalledOnce();
  });

  it.each(["staff", "read_only"])("does not capture a 'remember ...' message from a %s", async (role) => {
    state.userRow = { ...OWNER_ROW, role };
    state.conversationRow = CONVERSATION_ROW;
    extractRememberDirectiveMock.mockReturnValue("something a lower-privilege user tried to save");
    authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });

    const body = {
      ...VALID_BODY,
      message: { id: "m1", role: "user", parts: [{ type: "text", text: "remember: something" }] },
    };
    await POST(chatRequest(body));

    expect(createMemoryMock).not.toHaveBeenCalled();
    expect(extractRememberDirectiveMock).not.toHaveBeenCalled();
  });
});
