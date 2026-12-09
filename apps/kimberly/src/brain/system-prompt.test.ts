import { describe, expect, it } from "vitest";

import { assembleSystemPrompt } from "./system-prompt";

describe("assembleSystemPrompt", () => {
  it("always introduces Kimberly, even with no profile or history", () => {
    const prompt = assembleSystemPrompt({ ownerProfile: null, recentConversationsSummary: null });
    expect(prompt).toContain("Kimberly");
    expect(prompt).not.toContain("About the owner");
    expect(prompt).not.toContain("Recent conversations");
  });

  it("includes the owner profile section when present", () => {
    const prompt = assembleSystemPrompt({
      ownerProfile: "Build Smart Direct sells rebar.",
      recentConversationsSummary: null,
    });
    expect(prompt).toContain("## About the owner and their businesses");
    expect(prompt).toContain("Build Smart Direct sells rebar.");
  });

  it("ignores a blank or whitespace-only profile", () => {
    const prompt = assembleSystemPrompt({ ownerProfile: "   ", recentConversationsSummary: null });
    expect(prompt).not.toContain("About the owner");
  });

  it("includes the recent-conversations section when present", () => {
    const prompt = assembleSystemPrompt({
      ownerProfile: null,
      recentConversationsSummary: '- "Rebar pricing": what should Q4 margins look like?',
    });
    expect(prompt).toContain("## Recent conversations");
    expect(prompt).toContain("Rebar pricing");
  });
});
