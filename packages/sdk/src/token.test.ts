import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { UnauthorizedError } from "./errors";
import { createAccessToken, verifyAccessToken } from "./token";

const SECRET = "test-shared-secret-at-least-this-long";

describe("createAccessToken / verifyAccessToken", () => {
  it("round-trips a token issued for an agent", async () => {
    const token = await createAccessToken({ agentId: "jaden", secret: SECRET });
    const verified = await verifyAccessToken({ token, agentId: "jaden", secret: SECRET });
    expect(verified.agentId).toBe("jaden");
  });

  it("rejects a token verified with the wrong secret", async () => {
    const token = await createAccessToken({ agentId: "jaden", secret: SECRET });
    await expect(
      verifyAccessToken({ token, agentId: "jaden", secret: "a-different-secret" }),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("rejects a token scoped to a different agent", async () => {
    const token = await createAccessToken({ agentId: "jaden", secret: SECRET });
    await expect(
      verifyAccessToken({ token, agentId: "iot-platform", secret: SECRET }),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("rejects an expired token", async () => {
    const key = new TextEncoder().encode(SECRET);
    const expired = await new SignJWT({ scope: "agent:jaden" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("jaden")
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 10)
      .sign(key);

    await expect(
      verifyAccessToken({ token: expired, agentId: "jaden", secret: SECRET }),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("clamps a requested TTL longer than 15 minutes down to 15 minutes", async () => {
    const token = await createAccessToken({
      agentId: "jaden",
      secret: SECRET,
      ttlSeconds: 60 * 60, // 1 hour requested
    });
    const verified = await verifyAccessToken({ token, agentId: "jaden", secret: SECRET });
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(verified.exp).toBeLessThanOrEqual(nowSeconds + 15 * 60 + 1);
  });
});
