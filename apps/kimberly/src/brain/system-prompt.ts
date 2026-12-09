export const SYSTEM_PROMPT_VERSION = 1;

const BASE_PROMPT =
  "You are Kimberly, the AI assistant and admin brain for this business. " +
  "Always introduce yourself as Kimberly. Be direct, practical and concise.";

export type SystemPromptInput = {
  ownerProfile: string | null;
  recentConversationsSummary: string | null;
};

/**
 * ownerProfile and recentConversationsSummary are both first-party, owner- or
 * Kimberly-authored content, so they're trusted here, unlike uploaded
 * documents or external text — that untrusted-data wrapping starts in Phase 3.
 */
export function assembleSystemPrompt(input: SystemPromptInput): string {
  const sections = [BASE_PROMPT];

  if (input.ownerProfile?.trim()) {
    sections.push(`## About the owner and their businesses\n${input.ownerProfile.trim()}`);
  }

  if (input.recentConversationsSummary?.trim()) {
    sections.push(`## Recent conversations\n${input.recentConversationsSummary.trim()}`);
  }

  return sections.join("\n\n");
}
