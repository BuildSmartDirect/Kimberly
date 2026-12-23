import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

/**
 * AES-256-GCM encryption for secrets Kimberly must be able to read back in
 * plaintext (not just hash-and-compare) — e.g. an agent's shared secret, or
 * a TOTP secret used to verify codes. Parameterized by key rather than
 * reading an env var directly, so different secret classes (agent
 * credentials, MFA secrets) can use independent keys without duplicating
 * this code — compromising one key shouldn't unlock the other class.
 */
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;

function keyBuffer(keyHex: string): Buffer {
  return Buffer.from(keyHex, "hex");
}

/** Stored format: `<iv>:<authTag>:<ciphertext>`, each hex-encoded. */
export function encryptSecret(plaintext: string, keyHex: string): string {
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyBuffer(keyHex), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${ciphertext.toString("hex")}`;
}

export function decryptSecret(encrypted: string, keyHex: string): string {
  const [ivHex, authTagHex, ciphertextHex] = encrypted.split(":");
  if (!ivHex || !authTagHex || !ciphertextHex) {
    throw new Error("Malformed encrypted secret");
  }
  const decipher = createDecipheriv(ALGORITHM, keyBuffer(keyHex), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, "hex")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
