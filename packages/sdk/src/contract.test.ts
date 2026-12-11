import { describe, expect, it } from "vitest";
import { STANDARD_TOOL_NAMES, STANDARD_TOOL_TIERS } from "./contract";

describe("standard contract", () => {
  it("defines exactly the 9 tools named in docs/kimberly-agent-spec.md", () => {
    expect(STANDARD_TOOL_NAMES).toEqual([
      "agent.health",
      "agent.status",
      "agent.metrics",
      "agent.list_tools",
      "agent.pause",
      "agent.resume",
      "agent.kill",
      "agent.config.get",
      "agent.config.set",
    ]);
  });

  it("assigns each standard tool the exact tier from the spec table", () => {
    expect(STANDARD_TOOL_TIERS).toEqual({
      "agent.health": "read",
      "agent.status": "read",
      "agent.metrics": "read",
      "agent.list_tools": "read",
      "agent.pause": "act",
      "agent.resume": "act",
      "agent.kill": "act",
      "agent.config.get": "read",
      "agent.config.set": "approve",
    });
  });

  it("has a tier entry for every standard tool name", () => {
    for (const name of STANDARD_TOOL_NAMES) {
      expect(STANDARD_TOOL_TIERS[name]).toBeDefined();
    }
  });
});
