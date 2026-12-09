import { describe, expect, it, vi } from "vitest";

import { calculateCostCents, MODEL_PRICING } from "./pricing";

describe("calculateCostCents", () => {
  it("computes cost from a known model's per-million-token rates", () => {
    const model = "claude-sonnet-5-5";
    MODEL_PRICING[model] = { inputPerMillionUsd: 3, outputPerMillionUsd: 15 };

    const result = calculateCostCents(model, 1_000_000, 1_000_000);

    expect(result).toEqual({ costCents: 1800, pricingKnown: true });
  });

  it("rounds to the nearest cent", () => {
    const model = "claude-haiku-5-5";
    MODEL_PRICING[model] = { inputPerMillionUsd: 1, outputPerMillionUsd: 5 };

    const result = calculateCostCents(model, 1000, 1000);

    expect(result.pricingKnown).toBe(true);
    expect(result.costCents).toBe(Math.round(((1000 / 1_000_000) * 1 + (1000 / 1_000_000) * 5) * 100));
  });

  it("returns zero cost and warns for an unknown model", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = calculateCostCents("not-a-real-model", 1000, 1000);

    expect(result).toEqual({ costCents: 0, pricingKnown: false });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("No pricing entry for requested model"));

    warn.mockRestore();
  });
});
