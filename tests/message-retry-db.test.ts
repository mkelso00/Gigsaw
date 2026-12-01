import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// A failed email or text that may go later is kept as RETRYING and sent again by the scheduler with
// backoff (runMessageRetries in src/lib/messaging.ts). The providers are faked with a stubbed fetch.
// Database tests: TEST_DATABASE_URL only.

vi.mock("server-only", () => ({}));

type Db = (typeof import("@/lib/db"))["prisma"];
const PROVIDER_ENV = { RESEND_API_KEY: "re_test", MAIL_FROM: "Gigsaw <bookings@send.gigsaw.invalid>", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+447700900000" };

describeDb("trying failed emails and texts again (database)", () => {
  let prisma: Db;
  let agencyId = "";
  /** What the fake providers answer next, in order; once used up, they answer 200. */
  let answers: number[] = [];
  let calls: { url: string; body: string }[] = [];
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    prisma = (await import("@/lib/db")).prisma;
    agencyId = (await createTestAgency(prisma, "retry")).agency.id;
    for (const [k, v] of Object.entries(PROVIDER_ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await removeTestAgency(prisma, agencyId);
  });

  beforeEach(() => {
    answers = [];
    calls = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: String(init.body) });
      const status = answers.shift() ?? 200;
      return new Response(status === 200 ? "{}" : `provider said ${status}`, { status });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const latest = (to: string) => prisma.message.findFirstOrThrow({ where: { agencyId, to }, orderBy: { createdAt: "desc" } });
  const email = (to: string, link = "https://gigsaw.invalid/o/secret-offer-token") => ({
    kind: "BOOKING_CHANGE" as const,
    agencyId,
    to,
    subject: "You've got an offer",
    email: { title: "You've got an offer", intro: `Open it here: ${link}` },
  });

  it("keeps an email the provider couldn't take right now, then sends it on the next try", async () => {
    const { sendEmail, runMessageRetries } = await import("@/lib/messaging");
    answers = [503];
    expect(await sendEmail(email("busy@retry.invalid"))).toBe("RETRYING");
    const m = await latest("busy@retry.invalid");
    expect(m).toMatchObject({ status: "RETRYING", attempts: 1, error: expect.stringMatching(/^503/) });
    // The Outbox copy has the link taken out; what's kept for the retry has it in full, so the email still works.
    expect(m.body).not.toContain("secret-offer-token");
    expect(JSON.stringify(m.retryPayload)).toContain("secret-offer-token");
    expect(JSON.stringify(m.retryPayload)).not.toContain("re_test");

    // Not due yet: nothing happens.
    expect(await runMessageRetries(new Date(m.nextAttemptAt!.getTime() - 1000))).toEqual({ sent: 0, failed: 0, waiting: 0 });
    // Due: sent, and what was kept is cleared.
    expect(await runMessageRetries(m.nextAttemptAt!)).toMatchObject({ sent: 1 });
    expect(await prisma.message.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
      status: "SENT",
      attempts: 2,
      nextAttemptAt: null,
      retryPayload: null,
      error: "",
    });
    expect(calls.map((c) => c.url)).toEqual(["https://api.resend.com/emails", "https://api.resend.com/emails"]);
    // The same email, as it was first sent (the database may keep its fields in another order).
    expect(JSON.parse(calls[1].body)).toEqual(JSON.parse(calls[0].body));
  });

  it("gives up after the fifth try and keeps it as Failed, with nothing kept to send", async () => {
    const { sendEmail, runMessageRetries } = await import("@/lib/messaging");
    answers = [500, 500, 500, 500, 500];
    await sendEmail(email("down@retry.invalid"));
    let m = await latest("down@retry.invalid");
    for (let i = 0; i < 4; i++) {
      await runMessageRetries(m.nextAttemptAt!);
      m = await prisma.message.findUniqueOrThrow({ where: { id: m.id } });
    }
    expect(m).toMatchObject({ status: "FAILED", attempts: 5, nextAttemptAt: null, retryPayload: null });
    expect(calls).toHaveLength(5);
  });

  it("doesn't try again when the provider refused it outright", async () => {
    const { sendEmail } = await import("@/lib/messaging");
    answers = [422];
    expect(await sendEmail(email("bad@retry.invalid"))).toBe("FAILED");
    expect(await latest("bad@retry.invalid")).toMatchObject({ status: "FAILED", nextAttemptAt: null, retryPayload: null });
  });

  it("tries a password reset, a test or a send someone is waiting on only once", async () => {
    const { sendEmail } = await import("@/lib/messaging");
    answers = [503, 503];
    expect(await sendEmail({ ...email("reset@retry.invalid"), kind: "PASSWORD_RESET" })).toBe("FAILED");
    expect(await sendEmail({ ...email("waiting@retry.invalid"), retry: false })).toBe("FAILED");
    expect((await latest("reset@retry.invalid")).retryPayload).toBeNull();
    expect((await latest("waiting@retry.invalid")).retryPayload).toBeNull();
  });

  it("tries a text again too", async () => {
    const { sendSms, runMessageRetries } = await import("@/lib/messaging");
    answers = [429];
    expect(await sendSms({ kind: "REMINDER", agencyId, to: "07700 900123", text: "Gig tonight at 7" })).toBe("RETRYING");
    const m = await prisma.message.findFirstOrThrow({ where: { agencyId, channel: "SMS" }, orderBy: { createdAt: "desc" } });
    expect(await runMessageRetries(m.nextAttemptAt!)).toMatchObject({ sent: 1 });
    expect(calls[1].url).toMatch(/api\.twilio\.com/);
    expect(calls[1].body).toContain("Body=Gig+tonight+at+7");
  });

  it("sends a due message once, however many runs overlap", async () => {
    const { sendEmail, runMessageRetries } = await import("@/lib/messaging");
    answers = [503];
    await sendEmail(email("once@retry.invalid"));
    const m = await latest("once@retry.invalid");
    calls = [];
    const runs = await Promise.all([runMessageRetries(m.nextAttemptAt!), runMessageRetries(m.nextAttemptAt!), runMessageRetries(m.nextAttemptAt!)]);
    expect(runs.reduce((t, r) => t + r.sent, 0)).toBe(1);
    expect(calls).toHaveLength(1);
  });
});
