import { describe, expect, it } from "vitest";
import { getHealthStatus } from "./health";

describe("getHealthStatus", () => {
  it("returns ok status with a version and the current timestamp", () => {
    const fixedNow = new Date("2026-01-01T00:00:00.000Z");
    const result = getHealthStatus(() => fixedNow);

    expect(result.status).toBe("ok");
    expect(result.version).toEqual(expect.any(String));
    expect(result.timestamp).toBe("2026-01-01T00:00:00.000Z");
  });
});
