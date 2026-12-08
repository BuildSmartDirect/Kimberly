import pino from "pino";

/**
 * Structured app logging, separate from the audit_log database table.
 * Redacts common secret-shaped keys as a defense-in-depth backstop — callers
 * must never pass secrets or full request bodies in the first place.
 */
const SECRET_KEYS = ["password", "secret", "token", "apiKey", "api_key", "authorization", "cookie"];
const REDACT_PATHS = SECRET_KEYS.flatMap((key) => [key, `*.${key}`]);

export function createLogger(name: string, destination?: pino.DestinationStream) {
  return pino(
    {
      name,
      level: process.env.LOG_LEVEL ?? "info",
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    },
    destination,
  );
}

export type Logger = ReturnType<typeof createLogger>;
