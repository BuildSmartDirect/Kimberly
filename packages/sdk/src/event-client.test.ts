import { describe, expect, it, vi } from "vitest";
import { sendEvent, type SendableEvent } from "./event-client";

const BASE_EVENT: SendableEvent = {
  agent_id: "jaden",
  type: "campaign.sent",
  severity: "info",
  occurred_at: "2026-12-02T19:30:00Z",
  tenant_id: "build-smart-direct",
  summary: "Holiday promo sent",
  data: { campaign_id: "cmp_123" },
};

/** A clock + sleep pair that advances together, so tests don't wait in real time. */
function makeFakeClock(startMs = 0) {
  let current = startMs;
  const now = () => current;
  const sleep = async (ms: number) => {
    current += ms;
  };
  return { now, sleep };
}

describe("sendEvent", () => {
  it("succeeds on the first attempt without retrying", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const { now, sleep } = makeFakeClock();

    await sendEvent(BASE_EVENT, { url: "https://kimberly.test/api/events", secret: "s", fetchImpl, now, sleep });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries on failure with backoff and eventually succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls < 3) return { ok: false, status: 500 } as Response;
      return { ok: true, status: 200 } as Response;
    });
    const { now, sleep } = makeFakeClock();
    const sleepSpy = vi.fn(sleep);

    await sendEvent(BASE_EVENT, {
      url: "https://kimberly.test/api/events",
      secret: "s",
      fetchImpl,
      now,
      sleep: sleepSpy,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleepSpy).toHaveBeenCalledTimes(2);
  });

  it("gives up once the configured max duration elapses", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 500 }) as Response);
    const { now, sleep } = makeFakeClock();

    await expect(
      sendEvent(BASE_EVENT, {
        url: "https://kimberly.test/api/events",
        secret: "s",
        fetchImpl,
        now,
        sleep,
        maxDurationMs: 5000,
      }),
    ).rejects.toThrow();

    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
  });

  it("generates a unique event_id when none is supplied", async () => {
    let capturedBody = "";
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return { ok: true, status: 200 } as Response;
    });

    await sendEvent(BASE_EVENT, {
      url: "https://kimberly.test/api/events",
      secret: "s",
      fetchImpl,
    });

    const parsed = JSON.parse(capturedBody);
    expect(parsed.event_id).toMatch(/^evt_/);
  });

  it("signs the exact body it sends, with freshness headers", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers["X-Kimberly-Signature"]).toBeTruthy();
      expect(headers["X-Kimberly-Timestamp"]).toBeTruthy();
      return { ok: true, status: 200 } as Response;
    });

    await sendEvent(BASE_EVENT, { url: "https://kimberly.test/api/events", secret: "s", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
