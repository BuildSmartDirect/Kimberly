import "server-only";

import { randomBytes } from "node:crypto";
import { decryptSecret as decrypt, encryptSecret as encrypt } from "@kimberly/auth";
import { env } from "@/lib/env";

/**
 * Agent credentials must be reversible (not hashed) — Kimberly needs the raw
 * secret both to mint that agent's access tokens and to verify its inbound
 * event signatures, both symmetric-key operations, not a hash comparison.
 * The actual AES-256-GCM logic lives in @kimberly/auth so it's shared with
 * (and not duplicated by) MFA secret encryption.
 */
export function generateAgentSecret(): string {
  return randomBytes(32).toString("hex");
}

export function encryptSecret(plaintext: string): string {
  return encrypt(plaintext, env.AGENT_CREDENTIAL_ENCRYPTION_KEY);
}

export function decryptSecret(encrypted: string): string {
  return decrypt(encrypted, env.AGENT_CREDENTIAL_ENCRYPTION_KEY);
}
