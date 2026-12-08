import { Writable } from "node:stream";

import { describe, expect, it } from "vitest";

import { createLogger } from "./logger";

function captureLines() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { stream, lines };
}

describe("createLogger", () => {
  it("redacts common secret-shaped fields", () => {
    const { stream, lines } = captureLines();
    const logger = createLogger("test", stream);

    logger.info({ password: "hunter2", apiKey: "sk_live_abc", user: "mike" }, "logged in");

    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry.password).toBe("[redacted]");
    expect(entry.apiKey).toBe("[redacted]");
    expect(entry.user).toBe("mike");
  });
});
