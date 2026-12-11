import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({ userRow: undefined as Row | undefined }));

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { registerAgentMock, callAgentManagementToolMock, AgentAlreadyRegisteredErrorMock, AgentNotFoundErrorMock } =
  vi.hoisted(() => {
    class AgentAlreadyRegisteredErrorMock extends Error {}
    class AgentNotFoundErrorMock extends Error {}
    return {
      registerAgentMock: vi.fn(),
      callAgentManagementToolMock: vi.fn(),
      AgentAlreadyRegisteredErrorMock,
      AgentNotFoundErrorMock,
    };
  });
vi.mock("@/brain/agents", () => ({
  registerAgent: registerAgentMock,
  callAgentManagementTool: callAgentManagementToolMock,
  AgentAlreadyRegisteredError: AgentAlreadyRegisteredErrorMock,
  AgentNotFoundError: AgentNotFoundErrorMock,
}));

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => Promise.resolve(table === schema.users && state.userRow ? [state.userRow] : []),
        }),
      }),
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

const { registerAgentAction, pauseAgentAction, resumeAgentAction, killAgentAction } = await import("./actions");

const OWNER_ROW: Row = { id: "user-1", tenantId: "tenant-1", clerkUserId: "clerk-owner", email: "owner@x.com", role: "owner" };
const READ_ONLY_ROW: Row = {
  id: "user-2",
  tenantId: "tenant-1",
  clerkUserId: "clerk-read-only",
  email: "read-only@x.com",
  role: "read_only",
};

function authAsOwner() {
  state.userRow = OWNER_ROW;
  authMock.mockResolvedValue({ userId: "clerk-owner", sessionClaims: { fva: [5, 0] } });
}

beforeEach(() => {
  authMock.mockReset();
  state.userRow = undefined;
  registerAgentMock.mockReset();
  callAgentManagementToolMock.mockReset();
});

describe("registerAgentAction", () => {
  it("registers an agent and returns its one-time secret", async () => {
    authAsOwner();
    registerAgentMock.mockResolvedValue({ agent: { agentId: "jaden" }, secret: "generated-secret" });

    const formData = new FormData();
    formData.set("manifestJson", JSON.stringify({ id: "jaden" }));
    const result = await registerAgentAction(formData);

    expect(result).toEqual({ ok: true, agentId: "jaden", secret: "generated-secret" });
    expect(registerAgentMock).toHaveBeenCalledWith(expect.anything(), {
      manifest: { id: "jaden" },
      actorUserId: "user-1",
      tenantId: "tenant-1",
    });
  });

  it("rejects malformed JSON", async () => {
    authAsOwner();
    const formData = new FormData();
    formData.set("manifestJson", "not json");
    const result = await registerAgentAction(formData);

    expect(result).toEqual({ ok: false, error: "That isn't valid JSON." });
    expect(registerAgentMock).not.toHaveBeenCalled();
  });

  it("rejects an empty manifest field", async () => {
    authAsOwner();
    const result = await registerAgentAction(new FormData());
    expect(result).toEqual({ ok: false, error: "Paste the agent's kimberly.agent.json manifest." });
  });

  it("surfaces a friendly error when the agent is already registered", async () => {
    authAsOwner();
    registerAgentMock.mockRejectedValue(new AgentAlreadyRegisteredErrorMock('Agent "jaden" is already registered'));

    const formData = new FormData();
    formData.set("manifestJson", JSON.stringify({ id: "jaden" }));
    const result = await registerAgentAction(formData);

    expect(result).toEqual({ ok: false, error: 'Agent "jaden" is already registered' });
  });

  it("read_only cannot register an agent", async () => {
    state.userRow = READ_ONLY_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("manifestJson", JSON.stringify({ id: "jaden" }));
    const result = await registerAgentAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(registerAgentMock).not.toHaveBeenCalled();
  });

  it("an unauthenticated request cannot register an agent", async () => {
    authMock.mockResolvedValue({ userId: null, sessionClaims: null });

    const formData = new FormData();
    formData.set("manifestJson", JSON.stringify({ id: "jaden" }));
    const result = await registerAgentAction(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(registerAgentMock).not.toHaveBeenCalled();
  });
});

describe.each([
  ["pauseAgentAction", () => pauseAgentAction, "agent.pause"],
  ["resumeAgentAction", () => resumeAgentAction, "agent.resume"],
  ["killAgentAction", () => killAgentAction, "agent.kill"],
] as const)("%s", (_name, getAction, tool) => {
  it("calls callAgentManagementTool with the right tool and revalidates", async () => {
    authAsOwner();
    callAgentManagementToolMock.mockResolvedValue({ agentId: "jaden", status: "paused" });

    const formData = new FormData();
    formData.set("agentId", "jaden");
    const result = await getAction()(formData);

    expect(result).toEqual({ ok: true });
    expect(callAgentManagementToolMock).toHaveBeenCalledWith(expect.anything(), {
      agentId: "jaden",
      tool,
      actorUserId: "user-1",
      tenantId: "tenant-1",
    });
  });

  it("returns a friendly error when the agent doesn't exist", async () => {
    authAsOwner();
    callAgentManagementToolMock.mockRejectedValue(new AgentNotFoundErrorMock('No registered agent "nope"'));

    const formData = new FormData();
    formData.set("agentId", "nope");
    const result = await getAction()(formData);

    expect(result).toEqual({ ok: false, error: 'No registered agent "nope"' });
  });

  it("surfaces the agent's own rejection message", async () => {
    authAsOwner();
    callAgentManagementToolMock.mockRejectedValue(new Error("agent unreachable"));

    const formData = new FormData();
    formData.set("agentId", "jaden");
    const result = await getAction()(formData);

    expect(result).toEqual({ ok: false, error: "agent unreachable" });
  });

  it("rejects a missing agent id", async () => {
    authAsOwner();
    const result = await getAction()(new FormData());
    expect(result).toEqual({ ok: false, error: "Missing agent id." });
    expect(callAgentManagementToolMock).not.toHaveBeenCalled();
  });

  it("read_only cannot call this action", async () => {
    state.userRow = READ_ONLY_ROW;
    authMock.mockResolvedValue({ userId: "clerk-read-only", sessionClaims: { fva: [5, 0] } });

    const formData = new FormData();
    formData.set("agentId", "jaden");
    const result = await getAction()(formData);

    expect(result).toEqual({ ok: false, error: "Not permitted." });
    expect(callAgentManagementToolMock).not.toHaveBeenCalled();
  });
});
