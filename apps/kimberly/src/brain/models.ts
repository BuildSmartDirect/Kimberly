// Chat-appropriate Claude models only — claude-fable-5-2 is a creative-writing
// model and isn't offered here; it can be added later if that changes.
export const AVAILABLE_MODELS = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fastest, cheapest)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (balanced, default)" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (highest quality)" },
] as const;

export type ModelId = (typeof AVAILABLE_MODELS)[number]["id"];

export const DEFAULT_MODEL: ModelId = "claude-sonnet-5-5";

/**
 * Precedence: the owner's Settings choice (stored on owner_profile) beats the
 * ops-level AI_MODEL env fallback, which beats the hardcoded default. Doesn't
 * re-validate against AVAILABLE_MODELS, so a DB value the picker hasn't
 * caught up to yet still resolves instead of silently falling through.
 */
export function resolveModel(
  dbSelectedModel: string | null | undefined,
  envModel: string | undefined,
): string {
  return dbSelectedModel || envModel || DEFAULT_MODEL;
}
