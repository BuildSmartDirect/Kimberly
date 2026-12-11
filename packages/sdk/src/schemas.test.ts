import { describe, expect, it } from "vitest";
import { AgentManifestSchema, EventEnvelopeSchema } from "./schemas";

describe("AgentManifestSchema", () => {
  const validManifest = {
    id: "campaign-platform",
    name: "Email Campaign Agent",
    owner: "Build Smart Direct",
    version: "1.0.0",
    mcp_url: "https://campaigns.example.com/mcp",
    event_types: ["campaign.sent", "campaign.failed", "contact.unsubscribed"],
    tools: [
      { name: "campaign.email.draft", tier: "act" },
      { name: "campaign.email.send", tier: "approve" },
    ],
    monthly_cost_cap_usd: 200,
  };

  it("accepts a manifest matching the spec's example", () => {
    expect(AgentManifestSchema.parse(validManifest)).toEqual(validManifest);
  });

  it("rejects an invalid permission tier", () => {
    const invalid = { ...validManifest, tools: [{ name: "x", tier: "god-mode" }] };
    expect(() => AgentManifestSchema.parse(invalid)).toThrow();
  });

  it("rejects a non-URL mcp_url", () => {
    expect(() => AgentManifestSchema.parse({ ...validManifest, mcp_url: "not-a-url" })).toThrow();
  });

  it("rejects a missing required field", () => {
    const { id: _id, ...withoutId } = validManifest;
    expect(() => AgentManifestSchema.parse(withoutId)).toThrow();
  });
});

describe("EventEnvelopeSchema", () => {
  const validEvent = {
    event_id: "evt_01HZX",
    agent_id: "campaign-platform",
    type: "campaign.sent",
    severity: "info",
    occurred_at: "2026-12-02T19:30:00Z",
    tenant_id: "build-smart-direct",
    summary: "Holiday promo sent to 4,212 contacts",
    data: { campaign_id: "cmp_123", recipients: 4212 },
    cost_usd: 1.84,
  };

  it("accepts an event matching the spec's example", () => {
    expect(EventEnvelopeSchema.parse(validEvent)).toEqual(validEvent);
  });

  it("defaults data to an empty object when omitted", () => {
    const { data: _data, ...withoutData } = validEvent;
    expect(EventEnvelopeSchema.parse(withoutData).data).toEqual({});
  });

  it("rejects an invalid severity", () => {
    expect(() => EventEnvelopeSchema.parse({ ...validEvent, severity: "yikes" })).toThrow();
  });

  it("rejects a non-ISO occurred_at", () => {
    expect(() =>
      EventEnvelopeSchema.parse({ ...validEvent, occurred_at: "not-a-date" }),
    ).toThrow();
  });
});
