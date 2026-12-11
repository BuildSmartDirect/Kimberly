import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

type Row = Record<string, unknown>;

const { listAgentsMock, loadAgentWithSecretMock, recordHealthCheckMock } = vi.hoisted(() => ({
  listAgentsMock: vi.fn(),
  loadAgentWithSecretMock: vi.fn(),
  recordHealthCheckMock: vi.fn(),
}));
vi.mock("@/brain/agents", () => ({
  listAgents: listAgentsMock,
  loadAgentWithSecret: loadAgentWithSecretMock,
  recordHealthCheck: recordHealthCheckMock,
}));

const { callAgentToolMock } = vi.hoisted(() => ({ callAgentToolMock: vi.fn() }));
vi.mock("@kimberly/sdk", () => ({ callAgentTool: callAgentToolMock }));

const { runAgentHealthChecks } = await import("./health-check");

function agentRow(overrides: Row = {}): Row {
  return { id: "agent-uuid-1", agentId: "jaden", name: "Jaden", mcpUrl: "https://jaden.example.test/mcp", status: "online", monthlyCostCapCents: null, createdAt: new Date(), ...overrides };
}

beforeEach(() => {
  listAgentsMock.mockReset();
  loadAgentWithSecretMock.mockReset();
  recordHealthCheckMock.mockReset();
  callAgentToolMock.mockReset();
  loadAgentWithSecretMock.mockResolvedValue({ secret: "shared-secret", mcpUrl: "https://jaden.example.test/mcp" });
});

describe("runAgentHealthChecks", () => {
  it("does nothing when no agents are registered", async () => {
    listAgentsMock.mockResolvedValue([]);
    const result = await runAgentHealthChecks({} as never);
    expect(result).toEqual({ checked: 0 });
    expect(recordHealthCheckMock).not.toHaveBeenCalled();
  });

  it("records a successful health check", async () => {
    listAgentsMock.mockResolvedValue([agentRow()]);
    callAgentToolMock.mockResolvedValue({ status: "ok", version: "1.0.0", uptimeSeconds: 42 });

    const result = await runAgentHealthChecks({} as never);

    expect(result).toEqual({ checked: 1 });
    expect(callAgentToolMock).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "jaden", toolName: "agent.health" }),
    );
    expect(recordHealthCheckMock).toHaveBeenCalledWith({}, "jaden", { ok: true, status: "ok" });
  });

  it("records a degraded health check as ok", async () => {
    listAgentsMock.mockResolvedValue([agentRow()]);
    callAgentToolMock.mockResolvedValue({ status: "degraded", version: "1.0.0", uptimeSeconds: 42 });

    await runAgentHealthChecks({} as never);

    expect(recordHealthCheckMock).toHaveBeenCalledWith({}, "jaden", { ok: true, status: "degraded" });
  });

  it("records a failed call as not ok with an error message", async () => {
    listAgentsMock.mockResolvedValue([agentRow()]);
    callAgentToolMock.mockRejectedValue(new Error("agent unreachable"));

    await runAgentHealthChecks({} as never);

    expect(recordHealthCheckMock).toHaveBeenCalledWith({}, "jaden", {
      ok: false,
      errorMessage: "agent unreachable",
    });
  });

  it("skips agents that are paused or killed", async () => {
    listAgentsMock.mockResolvedValue([agentRow({ status: "paused" }), agentRow({ agentId: "iot-platform", status: "killed" })]);

    const result = await runAgentHealthChecks({} as never);

    expect(result).toEqual({ checked: 0 });
    expect(callAgentToolMock).not.toHaveBeenCalled();
    expect(recordHealthCheckMock).not.toHaveBeenCalled();
  });

  it("keeps checking other agents when one fails to load its secret", async () => {
    listAgentsMock.mockResolvedValue([agentRow(), agentRow({ agentId: "iot-platform" })]);
    loadAgentWithSecretMock.mockRejectedValueOnce(new Error("decrypt failed"));
    callAgentToolMock.mockResolvedValue({ status: "ok", version: "1.0.0", uptimeSeconds: 1 });

    const result = await runAgentHealthChecks({} as never);

    expect(result).toEqual({ checked: 2 });
    expect(recordHealthCheckMock).toHaveBeenCalledWith({}, "jaden", { ok: false, errorMessage: "decrypt failed" });
    expect(recordHealthCheckMock).toHaveBeenCalledWith({}, "iot-platform", { ok: true, status: "ok" });
  });
});
