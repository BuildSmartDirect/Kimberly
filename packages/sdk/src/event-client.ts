import { randomUUID } from "node:crypto";
import { signEvent } from "./event-signing";
import { EventEnvelopeSchema, type EventEnvelope } from "./schemas";

const DEFAULT_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const INITIAL_DELAY_MS = 1000;
const MAX_DELAY_MS = 5 * 60 * 1000;

export type SendableEvent = Omit<EventEnvelope, "event_id"> & { event_id?: string };

export interface SendEventOptions {
  url: string;
  secret: string;
  /** Defaults to the global fetch; injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Total time to keep retrying before giving up. Defaults to 24 hours per the spec. */
  maxDurationMs?: number;
  /** Injectable clock for tests; defaults to Date.now. */
  now?: () => number;
  /** Injectable sleep for tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Signs and POSTs an event to Kimberly's /api/events, retrying with
 * exponential backoff for up to maxDurationMs (24h by default) per the
 * spec's "agents retry failed sends with backoff for up to 24 hours".
 * Throws once the deadline passes without a successful (2xx) response.
 */
export async function sendEvent(event: SendableEvent, options: SendEventOptions): Promise<void> {
  const {
    url,
    secret,
    fetchImpl = fetch,
    maxDurationMs = DEFAULT_MAX_DURATION_MS,
    now = Date.now,
    sleep = defaultSleep,
  } = options;

  const fullEvent: EventEnvelope = EventEnvelopeSchema.parse({
    ...event,
    event_id: event.event_id ?? `evt_${randomUUID()}`,
  });
  const rawBody = JSON.stringify(fullEvent);
  const deadline = now() + maxDurationMs;

  let delayMs = INITIAL_DELAY_MS;
  let lastError: unknown;

  for (;;) {
    try {
      const { signature, timestamp } = signEvent(rawBody, secret);
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Kimberly-Signature": signature,
          "X-Kimberly-Timestamp": timestamp,
        },
        body: rawBody,
      });
      if (response.ok) return;
      lastError = new Error(`Kimberly rejected event ${fullEvent.event_id}: HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }

    if (now() + delayMs >= deadline) {
      throw lastError instanceof Error
        ? lastError
        : new Error(`Failed to send event ${fullEvent.event_id} to Kimberly`);
    }
    await sleep(delayMs);
    delayMs = Math.min(delayMs * 2, MAX_DELAY_MS);
  }
}
