import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";
import { messageLogQuery, messageLogWhere, readMessageLogFilter } from "@/lib/message-log";

// The message log's filters (Settings → Notifications → Message log, and its spreadsheet download): how far back,
// the type, email or text, and words that must all appear in the recipient, subject or text. This is how a business
// finds which acts it offered gigs to, as those emails never reach its own sent folder.

vi.mock("server-only", () => ({}));

type Db = typeof import("@/lib/db");

it("reads the filters, falling back to the defaults for anything unknown", () => {
  expect(readMessageLogFilter({})).toEqual({ days: "7", kind: "", channel: "", q: "" });
  expect(readMessageLogFilter({ days: "2", kind: "BOOKING_CHANGE", channel: "SMS", q: "  Crown " })).toEqual({
    days: "2",
    kind: "BOOKING_CHANGE",
    channel: "SMS",
    q: "Crown",
  });
  expect(readMessageLogFilter({ days: "99", kind: "drop table", channel: "FAX" })).toEqual({ days: "7", kind: "", channel: "", q: "" });
  expect(readMessageLogFilter(new URLSearchParams("days=all&q=x"))).toMatchObject({ days: "all", q: "x" });
  expect(messageLogQuery({ days: "7", kind: "", channel: "", q: "" })).toBe("");
  expect(messageLogQuery({ days: "2", kind: "BOOKING_CHANGE", channel: "", q: "offer" })).toBe("?days=2&kind=BOOKING_CHANGE&q=offer");
});

describeDb("message log filters (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let otherId = "";
  const now = new Date("2026-12-14T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    agencyId = (await createTestAgency(prisma, "msglog")).agency.id;
    otherId = (await createTestAgency(prisma, "msglog2")).agency.id;
    const base = { status: "SENT", provider: "resend" };
    await prisma.message.createMany({
      data: [
        {
          ...base,
          agencyId,
          kind: "BOOKING_CHANGE",
          channel: "EMAIL",
          to: "sam@acts.test",
          subject: "Booking offer: The Crown, Fri 12 Dec",
          body: "Hi Sam, would like to book you. The Crown, Leeds",
          createdAt: hoursAgo(5),
        },
        {
          ...base,
          agencyId,
          kind: "BOOKING_CHANGE",
          channel: "SMS",
          to: "07700900001",
          subject: "",
          body: "Suave: booking offer, The Swan 13 Dec. Accept or decline",
          createdAt: hoursAgo(30),
        },
        {
          ...base,
          agencyId,
          kind: "BOOKING_CHANGE",
          channel: "EMAIL",
          to: "jo@acts.test",
          subject: "Booking offer: The Crown, Sat 6 Dec",
          body: "Hi Jo",
          createdAt: hoursAgo(24 * 5),
        },
        {
          ...base,
          agencyId,
          kind: "QUOTE",
          channel: "EMAIL",
          to: "bride@example.test",
          subject: "Your proposal",
          body: "Crown package",
          createdAt: hoursAgo(2),
        },
        {
          ...base,
          agencyId: otherId,
          kind: "BOOKING_CHANGE",
          channel: "EMAIL",
          to: "x@acts.test",
          subject: "Booking offer: The Crown",
          body: "",
          createdAt: hoursAgo(1),
        },
      ],
    });
  });

  afterAll(async () => {
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, otherId);
  });

  const find = async (q: Record<string, string>) =>
    (await prisma.message.findMany({ where: messageLogWhere(agencyId, readMessageLogFilter(q), now), orderBy: { createdAt: "desc" } })).map((m) => m.to);

  it("only ever lists the business's own messages, newest first, from the last 7 days by default", async () => {
    expect(await find({})).toEqual(["bride@example.test", "sam@acts.test", "07700900001", "jo@acts.test"]);
    expect(await find({ days: "all" })).toHaveLength(4);
  });

  it("finds the offers sent in the last 2 days, by email and by text", async () => {
    expect(await find({ days: "2", kind: "BOOKING_CHANGE", q: "offer" })).toEqual(["sam@acts.test", "07700900001"]);
    expect(await find({ days: "1", kind: "BOOKING_CHANGE" })).toEqual(["sam@acts.test"]);
    expect(await find({ days: "2", channel: "SMS" })).toEqual(["07700900001"]);
  });

  it("needs every word searched for, in any case, somewhere in the message", async () => {
    expect(await find({ q: "crown" })).toEqual(["bride@example.test", "sam@acts.test", "jo@acts.test"]);
    expect(await find({ q: "crown offer" })).toEqual(["sam@acts.test", "jo@acts.test"]);
    expect(await find({ q: "jo@acts" })).toEqual(["jo@acts.test"]);
    expect(await find({ q: "nothing-like-this" })).toEqual([]);
  });
});
