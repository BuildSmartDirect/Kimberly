import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { AGENT_CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64) } }));

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  tenantRow: undefined as Row | undefined,
  insertedEvents: [] as Row[],
  insertConflict: false,
  updatedAgents: [] as Row[],
}));

const { loadAgentWithSecretMock } = vi.hoisted(() => ({ loadAgentWithSecretMock: vi.fn() }));
vi.mock("@/brain/agents", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/brain/agents");
  return { ...actual, loadAgentWithSecret: loadAgentWithSecretMock };
});

const { verifyEventSignatureMock } = vi.hoisted(() => ({ verifyEventSignatureMock: vi.fn() }));
vi.mock("@kimberly/sdk", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@kimberly/sdk");
  return { ...actual, verifyEventSignature: verifyEventSignatureMock };
});

vi.mock("@/lib/db", async () => {
  const schema = await vi.importActual<typeof import("@kimberly/db")>("@kimberly/db");

  const tx = {
    execute: () => Promise.resolve(),
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            if (table === schema.tenants) return Promise.resolve(state.tenantRow ? [state.tenantRow] : []);
            return Promise.resolve([]);
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Row) => ({
        onConflictDoNothing: () => ({
          returning: () => {
            if (table === schema.events) {
              state.insertedEvents.push(values);
              return Promise.resolve(state.insertConflict ? [] : [{ id: "event-1" }]);
            }
            return Promise.resolve([]);
          },
        }),
      }),
    }),
  };

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            if (table === schema.tenants) return Promise.resolve(state.tenantRow ? [state.tenantRow] : []);
            return Promise.resolve([]);
          },
        }),
      }),
    }),
    update: (table: unknown) => ({
      set: (values: Row) => ({
        where: () => {
          if (table === schema.agents) state.updatedAgents.push(values);
          return Promise.resolve();
        },
      }),
    }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  };

  return { db };
});

const { POST } = await import("./route");
const { AgentNotFoundError } = await import("@/brain/agents");

function eventRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/events", {
    method: "POST",
    headers: { "x-kimberly-signature": "sig", "x-kimberly-timestamp": "123", ...headers },
    body: JSON.stringify(body),
  });
}

const VALID_EVENT = {
  event_id: "evt_1",
  agent_id: "jaden",
  type: "campaign.sent",
  severity: "info",
  occurred_at: new Date().toISOString(),
  tenant_id: "11111111-1111-1111-1111-111111111111",
  summary: "Sent a campaign",
  data: {},
};

const AGENT_WITH_SECRET = {
  id: "agent-1",
  agentId: "jaden",
  mcpUrl: "https://jaden.example.test/mcp",
  manifest: {},
  status: "online",
  secret: "shared-secret",
};

beforeEach(() => {
  state.tenantRow = { id: VALID_EVENT.tenant_id };
  state.insertedEvents = [];
  state.insertConflict = false;
  state.updatedAgents = [];
  loadAgentWithSecretMock.mockReset();
  loadAgentWithSecretMock.mockResolvedValue(AGENT_WITH_SECRET);
  verifyEventSignatureMock.mockReset();
  verifyEventSignatureMock.mockReturnValue(true);
});

describe("POST /api/events", () => {
  it("rejects a request missing signature headers", async () => {
    const response = await POST(
      new Request("http://localhost/api/events", { method: "POST", body: JSON.stringify(VALID_EVENT) }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(
      new Request("http://localhost/api/events", {
        method: "POST",
        headers: { "x-kimberly-signature": "sig", "x-kimberly-timestamp": "123" },
        body: "not json",
      }),
    );
    expect(response.status).toBe(400);
  });

  it("rejects an envelope that fails schema validation", async () => {
    const response = await POST(eventRequest({ ...VALID_EVENT, severity: "not-a-severity" }));
    expect(response.status).toBe(400);
  });

  it("rejects an unknown agent", async () => {
    loadAgentWithSecretMock.mockRejectedValue(new AgentNotFoundError("nope"));
    const response = await POST(eventRequest(VALID_EVENT));
    expect(response.status).toBe(401);
  });

  it("rejects an invalid signature", async () => {
    verifyEventSignatureMock.mockReturnValue(false);
    const response = await POST(eventRequest(VALID_EVENT));
    expect(response.status).toBe(401);
  });

  it("rejects an unknown tenant_id", async () => {
    state.tenantRow = undefined;
    const response = await POST(eventRequest(VALID_EVENT));
    expect(response.status).toBe(400);
  });

  it("stores a valid event and converts cost_usd to cents", async () => {
    const response = await POST(eventRequest({ ...VALID_EVENT, cost_usd: 1.84 }));
    expect(response.status).toBe(200);
    expect(state.insertedEvents).toHaveLength(1);
    expect(state.insertedEvents[0]).toMatchObject({ eventId: "evt_1", costCents: 184 });
  });

  it("acknowledges a duplicate event_id without erroring", async () => {
    state.insertConflict = true;
    const response = await POST(eventRequest(VALID_EVENT));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, duplicate: true });
  });

  it("flips agent status to down on a critical event", async () => {
    await POST(eventRequest({ ...VALID_EVENT, severity: "critical" }));
    expect(state.updatedAgents).toEqual([expect.objectContaining({ status: "down" })]);
  });

  it("does not flip status for a non-critical event", async () => {
    await POST(eventRequest(VALID_EVENT));
    expect(state.updatedAgents).toHaveLength(0);
  });

  it("does not flip status for a critical event when the agent is already paused", async () => {
    loadAgentWithSecretMock.mockResolvedValue({ ...AGENT_WITH_SECRET, status: "paused" });
    await POST(eventRequest({ ...VALID_EVENT, severity: "critical" }));
    expect(state.updatedAgents).toHaveLength(0);
  });

  it("does not flip status for a duplicate critical event", async () => {
    state.insertConflict = true;
    await POST(eventRequest({ ...VALID_EVENT, severity: "critical" }));
    expect(state.updatedAgents).toHaveLength(0);
  });
});
