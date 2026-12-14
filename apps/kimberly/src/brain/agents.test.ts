import { agents, agentCredentials, agentHealthChecks } from "@kimberly/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const { writeAuditMock } = vi.hoisted(() => ({ writeAuditMock: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@kimberly/logger", () => ({ writeAudit: writeAuditMock }));

const { createAccessTokenMock, callAgentToolMock } = vi.hoisted(() => ({
  createAccessTokenMock: vi.fn().mockResolvedValue("fake-access-token"),
  callAgentToolMock: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@kimberly/sdk", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@kimberly/sdk");
  return { ...actual, createAccessToken: createAccessTokenMock, callAgentTool: callAgentToolMock };
});

const { encryptSecretMock, decryptSecretMock, generateAgentSecretMock } = vi.hoisted(() => ({
  encryptSecretMock: vi.fn((plaintext: string) => `enc(${plaintext})`),
  decryptSecretMock: vi.fn((encrypted: string) => encrypted.replace(/^enc\(|\)$/g, "")),
  generateAgentSecretMock: vi.fn(() => "generated-secret"),
}));
vi.mock("@/lib/agent-credentials", () => ({
  encryptSecret: encryptSecretMock,
  decryptSecret: decryptSecretMock,
  generateAgentSecret: generateAgentSecretMock,
}));

function awaitable<T>(value: T, extras: Record<string, unknown> = {}) {
  return Object.assign(Promise.resolve(value), extras);
}

function makeFakeDb(opts: { agentRows?: Row[]; healthCheckRows?: Row[] } = {}) {
  const agentRows = opts.agentRows ?? [];
  const healthCheckRows = opts.healthCheckRows ?? [];
  const inserted: Array<{ table: unknown; values: Row }> = [];
  const updated: Array<{ table: unknown; values: Row }> = [];

  const db = {
    select(_fields?: unknown) {
      return {
        from(table: unknown) {
          if (table === agentHealthChecks) {
            return {
              where: () => ({
                orderBy: () => ({
                  limit: (n: number) => Promise.resolve(healthCheckRows.slice(0, n)),
                }),
              }),
            };
          }
          return {
            innerJoin: () => ({
              where: () => ({ limit: () => Promise.resolve(agentRows.slice(0, 1)) }),
            }),
            where: () => ({ limit: () => Promise.resolve(agentRows.slice(0, 1)) }),
            orderBy: () => Promise.resolve(agentRows),
          };
        },
      };
    },
    insert(table: unknown) {
      return {
        values: (values: Row) => {
          inserted.push({ table, values });
          const row = { id: "agent-uuid-1", createdAt: new Date("2026-01-01T00:00:00Z"), ...values };
          return awaitable(undefined, { returning: () => Promise.resolve([row]) });
        },
      };
    },
    update(table: unknown) {
      return {
        set: (values: Row) => ({
          where: () => {
            updated.push({ table, values });
            const row = { ...(agentRows[0] ?? { id: "agent-uuid-1" }), ...values };
            return awaitable(undefined, { returning: () => Promise.resolve([row]) });
          },
        }),
      };
    },
  };
  return { db: db as never, inserted, updated };
}

const MANIFEST = {
  id: "jaden",
  name: "Jaden",
  owner: "build-smart-direct",
  version: "1.0.0",
  mcp_url: "https://jaden.example.test/mcp",
  event_types: ["campaign.sent"],
  tools: [
    { name: "campaign.stats.get", tier: "read" },
    { name: "campaign.cancel", tier: "act" },
  ],
  monthly_cost_cap_usd: 50,
};

const {
  registerAgent,
  listAgents,
  getAgent,
  getAgentAccessToken,
  callAgentReadTool,
  callAgentManagementTool,
  recordHealthCheck,
  AgentNotFoundError,
  AgentAlreadyRegisteredError,
  AgentToolTierError,
} = await import("./agents");

beforeEach(() => {
  writeAuditMock.mockClear();
  createAccessTokenMock.mockClear();
  callAgentToolMock.mockClear();
  encryptSecretMock.mockClear();
  decryptSecretMock.mockClear();
});

describe("registerAgent", () => {
  it("rejects a manifest for an agent already registered", async () => {
    const { db } = makeFakeDb({ agentRows: [{ id: "existing" }] });
    await expect(
      registerAgent(db, { manifest: MANIFEST, actorUserId: "user-1", tenantId: "tenant-1" }),
    ).rejects.toThrow(AgentAlreadyRegisteredError);
  });

  it("stores the manifest, encrypts the generated secret, and audits the registration", async () => {
    const { db, inserted } = makeFakeDb({ agentRows: [] });
    const result = await registerAgent(db, {
      manifest: MANIFEST,
      actorUserId: "user-1",
      tenantId: "tenant-1",
    });

    expect(result.secret).toBe("generated-secret");
    expect(result.agent.agentId).toBe("jaden");
    expect(result.agent.monthlyCostCapCents).toBe(5000);

    const credentialInsert = inserted.find((entry) => entry.table === agentCredentials);
    expect(credentialInsert?.values.encryptedSecret).toBe("enc(generated-secret)");

    expect(writeAuditMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ tenantId: "tenant-1", action: "agent.register", target: "agent:jaden" }),
    );
  });

  it("rejects an invalid manifest", async () => {
    const { db } = makeFakeDb({ agentRows: [] });
    await expect(
      registerAgent(db, { manifest: { id: "jaden" }, actorUserId: "user-1", tenantId: "tenant-1" }),
    ).rejects.toThrow();
  });
});

describe("listAgents", () => {
  it("maps rows to RegisteredAgent", async () => {
    const { db } = makeFakeDb({
      agentRows: [
        {
          id: "agent-1",
          agentId: "jaden",
          name: "Jaden",
          mcpUrl: "https://jaden.example.test/mcp",
          status: "online",
          monthlyCostCapCents: 5000,
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    });
    const result = await listAgents(db);
    expect(result).toEqual([
      {
        id: "agent-1",
        agentId: "jaden",
        name: "Jaden",
        mcpUrl: "https://jaden.example.test/mcp",
        status: "online",
        monthlyCostCapCents: 5000,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
  });
});

describe("getAgent", () => {
  it("returns the agent mapped to a RegisteredAgent", async () => {
    const { db } = makeFakeDb({
      agentRows: [
        {
          id: "agent-1",
          agentId: "jaden",
          name: "Jaden",
          mcpUrl: "https://jaden.example.test/mcp",
          status: "online",
          monthlyCostCapCents: null,
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    });
    const result = await getAgent(db, "jaden");
    expect(result).toEqual({
      id: "agent-1",
      agentId: "jaden",
      name: "Jaden",
      mcpUrl: "https://jaden.example.test/mcp",
      status: "online",
      monthlyCostCapCents: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
  });

  it("returns null for an unknown agent", async () => {
    const { db } = makeFakeDb({ agentRows: [] });
    const result = await getAgent(db, "nope");
    expect(result).toBeNull();
  });
});

const AGENT_ROW_WITH_SECRET = {
  id: "agent-1",
  agentId: "jaden",
  mcpUrl: "https://jaden.example.test/mcp",
  manifest: MANIFEST,
  status: "online",
  encryptedSecret: "enc(shared-secret)",
};

describe("getAgentAccessToken", () => {
  it("decrypts the stored secret and mints a token", async () => {
    const { db } = makeFakeDb({ agentRows: [AGENT_ROW_WITH_SECRET] });
    const token = await getAgentAccessToken(db, "jaden");
    expect(token).toBe("fake-access-token");
    expect(createAccessTokenMock).toHaveBeenCalledWith({ agentId: "jaden", secret: "shared-secret" });
  });

  it("throws AgentNotFoundError for an unregistered agent", async () => {
    const { db } = makeFakeDb({ agentRows: [] });
    await expect(getAgentAccessToken(db, "jaden")).rejects.toThrow(AgentNotFoundError);
  });
});

describe("callAgentReadTool", () => {
  it("calls a read-tier tool declared in the manifest", async () => {
    const { db } = makeFakeDb({ agentRows: [AGENT_ROW_WITH_SECRET] });
    callAgentToolMock.mockResolvedValueOnce({ opens: 10 });

    const result = await callAgentReadTool(db, "jaden", "campaign.stats.get", { campaignId: "cmp_1" });

    expect(result).toEqual({ opens: 10 });
    expect(callAgentToolMock).toHaveBeenCalledWith({
      mcpUrl: "https://jaden.example.test/mcp",
      agentId: "jaden",
      secret: "shared-secret",
      toolName: "campaign.stats.get",
      input: { campaignId: "cmp_1" },
    });
  });

  it("refuses a tool that isn't read-tier in the manifest", async () => {
    const { db } = makeFakeDb({ agentRows: [AGENT_ROW_WITH_SECRET] });
    await expect(callAgentReadTool(db, "jaden", "campaign.cancel")).rejects.toThrow(AgentToolTierError);
    expect(callAgentToolMock).not.toHaveBeenCalled();
  });

  it("refuses a tool not declared in the manifest at all", async () => {
    const { db } = makeFakeDb({ agentRows: [AGENT_ROW_WITH_SECRET] });
    await expect(callAgentReadTool(db, "jaden", "not.a.real.tool")).rejects.toThrow(AgentToolTierError);
  });
});

describe("callAgentManagementTool", () => {
  it.each([
    ["agent.pause", "paused"],
    ["agent.resume", "online"],
    ["agent.kill", "killed"],
  ] as const)("calls %s and sets status to %s", async (tool, expectedStatus) => {
    const { db, updated } = makeFakeDb({ agentRows: [AGENT_ROW_WITH_SECRET] });

    const result = await callAgentManagementTool(db, {
      agentId: "jaden",
      tool,
      actorUserId: "user-1",
      tenantId: "tenant-1",
    });

    expect(callAgentToolMock).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "jaden", secret: "shared-secret", toolName: tool }),
    );
    expect(result.status).toBe(expectedStatus);
    expect(updated[0]?.values.status).toBe(expectedStatus);
    expect(writeAuditMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ action: tool, target: "agent:jaden", tenantId: "tenant-1" }),
    );
  });
});

describe("recordHealthCheck", () => {
  it("throws AgentNotFoundError for an unregistered agent", async () => {
    const { db } = makeFakeDb({ agentRows: [] });
    await expect(recordHealthCheck(db, "jaden", { ok: true })).rejects.toThrow(AgentNotFoundError);
  });

  it("always inserts a health check row", async () => {
    const { db, inserted } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "online" }],
      healthCheckRows: [{ ok: true }],
    });
    await recordHealthCheck(db, "jaden", { ok: true, status: "ok" });
    const insert = inserted.find((entry) => entry.table === agentHealthChecks);
    expect(insert?.values).toMatchObject({ agentId: "agent-1", ok: true, status: "ok" });
  });

  it("flips status to down after two consecutive failures", async () => {
    const { db, updated } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "online" }],
      healthCheckRows: [{ ok: false }, { ok: false }],
    });
    await recordHealthCheck(db, "jaden", { ok: false, errorMessage: "timeout" });
    expect(updated).toEqual([expect.objectContaining({ table: agents, values: expect.objectContaining({ status: "down" }) })]);
  });

  it("does not flip to down after only one failure", async () => {
    const { db, updated } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "online" }],
      healthCheckRows: [{ ok: false }],
    });
    await recordHealthCheck(db, "jaden", { ok: false });
    expect(updated).toHaveLength(0);
  });

  it("flips status back to online after a successful check while down", async () => {
    const { db, updated } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "down" }],
    });
    await recordHealthCheck(db, "jaden", { ok: true, status: "ok" });
    expect(updated).toEqual([expect.objectContaining({ values: expect.objectContaining({ status: "online" }) })]);
  });

  it("never overrides a paused agent's status", async () => {
    const { db, updated } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "paused" }],
      healthCheckRows: [{ ok: false }, { ok: false }],
    });
    await recordHealthCheck(db, "jaden", { ok: false });
    expect(updated).toHaveLength(0);
  });

  it("never overrides a killed agent's status", async () => {
    const { db, updated } = makeFakeDb({
      agentRows: [{ id: "agent-1", agentId: "jaden", status: "killed" }],
    });
    await recordHealthCheck(db, "jaden", { ok: true, status: "ok" });
    expect(updated).toHaveLength(0);
  });
});
