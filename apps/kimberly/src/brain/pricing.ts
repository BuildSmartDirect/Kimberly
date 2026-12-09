export type ModelPricing = { inputPerMillionUsd: number; outputPerMillionUsd: number };

/**
 * !! PLACEHOLDER VALUES — DO NOT TRUST FOR REAL BILLING !!
 * Fill in real USD-per-million-token rates from https://www.anthropic.com/pricing
 * before the dashboard's monthly cost figure means anything. One entry per id
 * in brain/models.ts's AVAILABLE_MODELS.
 */
export const MODEL_PRICING: Record<string, ModelPricing> = {
  "claude-haiku-5-5": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 }, // TODO real price
  "claude-sonnet-5-5": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 }, // TODO real price
  "claude-opus-5-5": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 }, // TODO real price
};

export type CostResult = { costCents: number; pricingKnown: boolean };

export function calculateCostCents(model: string, inputTokens: number, outputTokens: number): CostResult {
  const pricing = MODEL_PRICING[model];
  if (!pricing) {
    console.warn(`[pricing] No pricing entry for model "${model}" — recording cost as 0. Add it to brain/pricing.ts.`);
    return { costCents: 0, pricingKnown: false };
  }

  const usd =
    (inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (outputTokens / 1_000_000) * pricing.outputPerMillionUsd;

  return { costCents: Math.round(usd * 100), pricingKnown: true };
}
