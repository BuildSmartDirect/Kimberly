import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signEvent, verifyEventSignature } from "./event-signing";

const SECRET = "test-event-signing-secret";
const BODY = JSON.stringify({ event_id: "evt_1", type: "campaign.sent" });

describe("signEvent / verifyEventSignature", () => {
  it("produces a signature matching a hand-computed HMAC vector", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    const expected = createHmac("sha256", SECRET).update(`${timestamp}.${BODY}`).digest("hex");
    expect(signature).toBe(expected);
  });

  it("accepts a correctly signed, fresh event", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    expect(verifyEventSignature({ rawBody: BODY, signature, timestamp, secret: SECRET })).toBe(
      true,
    );
  });

  it("rejects a tampered body", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    const tamperedBody = JSON.stringify({ event_id: "evt_1", type: "campaign.failed" });
    expect(
      verifyEventSignature({ rawBody: tamperedBody, signature, timestamp, secret: SECRET }),
    ).toBe(false);
  });

  it("rejects the wrong secret", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    expect(
      verifyEventSignature({
        rawBody: BODY,
        signature,
        timestamp,
        secret: "wrong-secret",
      }),
    ).toBe(false);
  });

  it("rejects a timestamp more than 5 minutes old", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    const sixMinutesLater = Number(timestamp) + 6 * 60;
    expect(
      verifyEventSignature({
        rawBody: BODY,
        signature,
        timestamp,
        secret: SECRET,
        now: sixMinutesLater,
      }),
    ).toBe(false);
  });

  it("rejects a timestamp more than 5 minutes in the future", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    const sixMinutesEarlier = Number(timestamp) - 6 * 60;
    expect(
      verifyEventSignature({
        rawBody: BODY,
        signature,
        timestamp,
        secret: SECRET,
        now: sixMinutesEarlier,
      }),
    ).toBe(false);
  });

  it("accepts a timestamp just inside the 5-minute window", () => {
    const { signature, timestamp } = signEvent(BODY, SECRET);
    const justUnderFiveMinutesLater = Number(timestamp) + 5 * 60 - 1;
    expect(
      verifyEventSignature({
        rawBody: BODY,
        signature,
        timestamp,
        secret: SECRET,
        now: justUnderFiveMinutesLater,
      }),
    ).toBe(true);
  });
});
