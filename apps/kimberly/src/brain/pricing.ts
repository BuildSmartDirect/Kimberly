export type ModelPricing = { inputPerMillionUsd: number; outputPerMillionUsd: number };

/**
 * USD per million tokens, base (non-batch, non-cached, global) tier from
 * https://claude.com/pricing as of 2026-12-10. Haiku has a second, higher
 * tier for prompts over 100K tokens — not used here since chat requests stay
 * well under that; revisit if a long-context use case is added later.
 */
export const MODEL_PRICING: Record<string, ModelPricing> = {
  "claude-haiku-5-5": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.5 },
  "claude-sonnet-5-5": { inputPerMillionUsd: 2, outputPerMillionUsd: 10 },
  "claude-opus-5-5": { inputPerMillionUsd: 4, outputPerMillionUsd: 20 },
};

export type CostResult = { costCents: number; pricingKnown: boolean };

export function calculateCostCents(model: string, inputTokens: number, outputTokens: number): CostResult {
  const pricing = MODEL_PRICING[model];
  if (!pricing) {
    console.warn("[pricing] No pricing entry for requested model — recording cost as 0. Add it to brain/pricing.ts.");
    return { costCents: 0, pricingKnown: false };
  }

  const usd =
    (inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (outputTokens / 1_000_000) * pricing.outputPerMillionUsd;

  return { costCents: Math.round(usd * 100), pricingKnown: true };
}
