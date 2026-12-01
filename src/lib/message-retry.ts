// When a failed email or text is tried again. Pure (no database or network), so it's tested on its
// own in tests/message-retry.test.ts; the sending and the scheduler job are in src/lib/messaging.ts.
//
// A message that fails for a reason that may pass (the provider is down or busy, the network dropped,
// it timed out) is kept as RETRYING and tried again after 1 minute, 5 minutes, 30 minutes and 2 hours.
// After the fifth try, or a failure that won't pass by itself (a bad address, a refused key, an email
// too big to send), it's FAILED and stays in the Outbox as before.

/** How long to wait before each try after the first: the 2nd try after 1 minute, and so on. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;

/** Tries in all, the first included. */
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** When to try again after `attempts` tries have failed, or null to give up. */
export function nextRetryAt(attempts: number, now = new Date()): Date | null {
  const wait = RETRY_DELAYS_MS[attempts - 1];
  return wait === undefined ? null : new Date(now.getTime() + wait);
}

/** A provider answered with an error. `status` is its HTTP status. */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** An error that won't go away by trying again, e.g. an email too big to send. */
export class PermanentSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentSendError";
  }
}

/**
 * Might trying again work? Yes for timeouts, network failures, rate limits (429) and the provider's own
 * errors (5xx). No for anything the provider refused outright (other 4xx: a bad address, a bad key,
 * a number that can't take texts), which would fail the same way every time.
 */
export function isTransient(e: unknown): boolean {
  if (e instanceof PermanentSendError) return false;
  if (e instanceof ProviderError) return e.status === 408 || e.status === 429 || e.status >= 500;
  // Thrown before any answer came back: a timeout (AbortError) or the network.
  return true;
}

/**
 * Kinds never tried again: Gigsaw's own account emails, whose links are a way into an account and
 * aren't kept even for a retry (the person can ask again), and test messages, sent while someone watches.
 */
export const NO_RETRY_KINDS: readonly string[] = ["PASSWORD_RESET", "WELCOME", "TEST"];

/** The most an email's attachments may add up to and still be kept for a retry. Bigger ones are tried once. */
export const MAX_RETRY_ATTACHMENT_BYTES = 1024 * 1024;
