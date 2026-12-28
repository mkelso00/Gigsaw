import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Over several days, saved for real: the team's time off, a two-day event's act on both days, and a proposal with a
// line over two days and a line on the second day, accepted into a two-day event. Database tests: TEST_DATABASE_URL only.

const state = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "10.9.8.7", "user-agent": "vitest" }),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/auth", async (orig) => {
  const real = await orig<typeof import("@/lib/auth")>();
  const signedIn = async () => state.user;
  return { ...real, requireUser: signedIn, requireStaff: signedIn, requireAdmin: signedIn };
});
vi.mock("@/lib/messaging", async (orig) => {
  const real = await orig<typeof import("@/lib/messaging")>();
  return { ...real, sendEmail: async () => "SENT", sendSms: async () => "SENT", sendPush: async () => 0 };
});

type Db = typeof import("@/lib/db");
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]).toString("base64")}`;

describeDb("bookings, proposals and events over several days, and team time off (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let adminId = "";
  let stamp = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "multiday", { defaultTimezone: "Europe/London" });
    agencyId = t.agency.id;
    adminId = t.admin.id;
    stamp = t.stamp;
    state.user = { ...t.user, role: "ADMIN" };
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await prisma.$disconnect();
  });

  it("books time off for a colleague, once however often it's saved, shows it for the dates and removes it", async () => {
    const { addTimeOff, removeTimeOff } = await import("@/actions/time-off");
    const { timeOffBetween } = await import("@/lib/time-off-server");
    const lucy = await prisma.user.create({
      data: { agencyId, name: "Lucy", email: `lucy-${stamp}@multiday.gigsaw.invalid`, passwordHash: "x", role: "AGENT" },
    });
    const fields = { userId: lucy.id, startDate: "2030-07-05", endDate: "2030-07-09", note: "Holiday" };
    expect((await addTimeOff(undefined, form(fields)))?.ok).toBe("Lucy is off 5–9 Jul 2030. It's on the calendar.");
    await addTimeOff(undefined, form(fields));
    expect(await prisma.staffTimeOff.count({ where: { userId: lucy.id } })).toBe(1);
    expect((await timeOffBetween(agencyId, "2030-07-09", "2030-07-12")).map((e) => [e.name, e.note])).toEqual([["Lucy", "Holiday"]]);
    expect(await timeOffBetween(agencyId, "2030-07-10", "2030-07-12")).toEqual([]);
    // Just yourself, for one day.
    expect((await addTimeOff(undefined, form({ startDate: "2030-07-12" })))?.ok).toMatch(/^You're off .*12 Jul 2030/);
    // Not someone outside the team.
    const act = await prisma.user.create({
      data: { agencyId, name: "An Act", email: `act-${stamp}@multiday.gigsaw.invalid`, passwordHash: "x", role: "ARTIST" },
    });
    expect((await addTimeOff(undefined, form({ ...fields, userId: act.id })))?.error).toBe("Choose someone in your team");
    const row = await prisma.staffTimeOff.findFirstOrThrow({ where: { userId: lucy.id } });
    await removeTimeOff(row.id);
    expect(await prisma.staffTimeOff.count({ where: { userId: lucy.id } })).toBe(0);
    expect(await prisma.staffTimeOff.count({ where: { userId: adminId } })).toBe(1);
  });

  it("adds an act to a two-day event on the second day only, and another on both days", async () => {
    const { addEventAct } = await import("@/actions/events");
    const e = await prisma.event.create({
      data: { agencyId, name: `Two-day event ${stamp}`, type: "CORPORATE", date: "2030-09-06", endDate: "2030-09-07", timezone: "Europe/London" },
    });
    const base = { startTime: "12:00", endTime: "18:00", sale: "500", status: "PENDING" };
    await addEventAct(e.id, undefined, form({ ...base, day: "2030-09-07" }));
    await addEventAct(e.id, undefined, form({ ...base, day: "2030-09-06", lastDay: "2030-09-07" }));
    // A day outside the event falls back to its first day.
    await addEventAct(e.id, undefined, form({ ...base, day: "2031-01-01" }));
    const gigs = await prisma.booking.findMany({ where: { eventId: e.id }, orderBy: { createdAt: "asc" } });
    expect(gigs.map((g) => [g.setStart.toISOString(), g.setEnd?.toISOString(), g.lastDay])).toEqual([
      ["2030-09-07T11:00:00.000Z", "2030-09-07T17:00:00.000Z", null],
      ["2030-09-06T11:00:00.000Z", "2030-09-07T17:00:00.000Z", "2030-09-07"],
      ["2030-09-06T11:00:00.000Z", "2030-09-06T17:00:00.000Z", null],
    ]);
  });

  it("accepts a proposal over two days into a two-day event, the long line becoming one booking over both days", async () => {
    const contact = await prisma.contact.create({ data: { agencyId, name: "Acme Ltd", email: `acme-${stamp}@multiday.gigsaw.invalid`, type: "CLIENT" } });
    const act = await prisma.artist.create({ data: { agencyId, name: `Weekend DJ ${stamp}`, email: `dj-${stamp}@multiday.gigsaw.invalid` } });
    const token = randomBytes(24).toString("base64url");
    const q = await prisma.quote.create({
      data: {
        agencyId,
        number: `QT-md-${stamp}`,
        contactId: contact.id,
        title: "Acme summer conference",
        eventType: "CORPORATE",
        status: "SENT",
        sentAt: new Date(),
        sentTo: contact.email,
        token,
        tokenExpiresAt: new Date("2031-01-01T00:00:00Z"),
        validUntil: "2030-12-31",
        terms: "1. Terms.",
        lines: {
          create: [
            {
              sort: 0,
              artistId: act.id,
              description: "DJ, both days",
              date: "2030-08-14",
              endDate: "2030-08-15",
              startTime: "10:00",
              endTime: "17:00",
              place: "Expo Hall",
              saleMinor: 150_000,
              costMinor: 100_000,
            },
            {
              sort: 1,
              artistId: null,
              description: "Evening band",
              date: "2030-08-15",
              startTime: "19:00",
              endTime: "23:00",
              place: "Expo Hall",
              saleMinor: 120_000,
            },
          ],
        },
      },
    });
    const { acceptProposal } = await import("@/lib/proposal-server");
    const done = await acceptProposal(token, { name: "Pat Acme", note: "", ip: "10.0.0.1", agent: "vitest", signature: PNG });
    expect(done).not.toBeNull();
    const event = await prisma.event.findFirstOrThrow({ where: { quotes: { some: { id: q.id } } }, include: { bookings: { orderBy: { setStart: "asc" } } } });
    expect([event.date, event.endDate]).toEqual(["2030-08-14", "2030-08-15"]);
    expect(event.bookings.map((b) => [b.notes.split("\n")[0], b.lastDay, b.setEnd?.toISOString()])).toEqual([
      ["DJ, both days", "2030-08-15", "2030-08-15T16:00:00.000Z"],
      ["Evening band", null, "2030-08-15T22:00:00.000Z"],
    ]);
  });
});
