import "server-only";

import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Encrypts each agent's shared secret at rest with AES-256-GCM. Agent
 * credentials must be reversible (not hashed) — Kimberly needs the raw
 * secret both to mint that agent's access tokens and to verify its inbound
 * event signatures, both symmetric-key operations, not a hash comparison.
 */
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;

function encryptionKey(): Buffer {
  return Buffer.from(env.AGENT_CREDENTIAL_ENCRYPTION_KEY, "hex");
}

export function generateAgentSecret(): string {
  return randomBytes(32).toString("hex");
}

/** Stored format: `<iv>:<authTag>:<ciphertext>`, each hex-encoded. */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${ciphertext.toString("hex")}`;
}

export function decryptSecret(encrypted: string): string {
  const [ivHex, authTagHex, ciphertextHex] = encrypted.split(":");
  if (!ivHex || !authTagHex || !ciphertextHex) {
    throw new Error("Malformed encrypted secret");
  }
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, "hex")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
