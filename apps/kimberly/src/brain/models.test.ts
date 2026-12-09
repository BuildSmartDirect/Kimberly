import { describe, expect, it } from "vitest";

import { DEFAULT_MODEL, resolveModel } from "./models";

describe("resolveModel", () => {
  it("prefers the owner's DB setting over everything else", () => {
    expect(resolveModel("claude-opus-5-5", "claude-haiku-5-5")).toBe("claude-opus-5-5");
  });

  it("falls back to the env var when there's no DB setting", () => {
    expect(resolveModel(null, "claude-haiku-5-5")).toBe("claude-haiku-5-5");
    expect(resolveModel(undefined, "claude-haiku-5-5")).toBe("claude-haiku-5-5");
  });

  it("falls back to the hardcoded default when neither is set", () => {
    expect(resolveModel(null, undefined)).toBe(DEFAULT_MODEL);
    expect(resolveModel(undefined, undefined)).toBe(DEFAULT_MODEL);
  });

  it("treats an empty-string DB setting as unset", () => {
    expect(resolveModel("", "claude-haiku-5-5")).toBe("claude-haiku-5-5");
  });
});
