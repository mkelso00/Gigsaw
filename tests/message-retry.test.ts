import { describe, expect, it } from "vitest";
import { isTransient, MAX_ATTEMPTS, nextRetryAt, PermanentSendError, ProviderError } from "@/lib/message-retry";

// When a failed email or text is tried again (src/lib/message-retry.ts).

describe("when to try again", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  const after = (attempts: number) => {
    const at = nextRetryAt(attempts, now);
    return at ? (at.getTime() - now.getTime()) / 60_000 : null;
  };

  it("backs off: 1 minute, 5 minutes, 30 minutes, 2 hours, then gives up", () => {
    expect([1, 2, 3, 4, 5].map(after)).toEqual([1, 5, 30, 120, null]);
    expect(MAX_ATTEMPTS).toBe(5);
  });
});

describe("which failures are worth trying again", () => {
  it("tries again when the provider is down or busy, or nothing came back", () => {
    expect(isTransient(new ProviderError(500, "500 oops"))).toBe(true);
    expect(isTransient(new ProviderError(503, "503 unavailable"))).toBe(true);
    expect(isTransient(new ProviderError(429, "429 slow down"))).toBe(true);
    expect(isTransient(new ProviderError(408, "408 timeout"))).toBe(true);
    expect(isTransient(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe(true);
    expect(isTransient(new TypeError("fetch failed"))).toBe(true);
  });

  it("doesn't when the provider refused it outright, or it can never go", () => {
    expect(isTransient(new ProviderError(422, "422 invalid to address"))).toBe(false);
    expect(isTransient(new ProviderError(401, "401 bad key"))).toBe(false);
    expect(isTransient(new ProviderError(400, "400 not a mobile number"))).toBe(false);
    expect(isTransient(new PermanentSendError("too big"))).toBe(false);
  });
});
