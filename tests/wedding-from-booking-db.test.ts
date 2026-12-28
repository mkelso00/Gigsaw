import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// A booking made with the type Wedding becomes a wedding of its own (wedding page, planner, emails, Wedding bookings),
// from New booking and from the quick pop-up, even at a place that isn't on the venue list. Other types still need a
// venue. Database tests: TEST_DATABASE_URL only.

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

describeDb("a Wedding booking becomes a wedding (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let stamp = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "wedbook", { defaultTimezone: "Europe/London" });
    agencyId = t.agency.id;
    stamp = t.stamp;
    state.user = { ...t.user, role: "ADMIN" };
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await prisma.$disconnect();
  });

  it("New booking with the type Wedding and no venue makes a wedding with the act on it, and opens it", async () => {
    const { createBooking } = await import("@/actions/bookings");
    const couple = await prisma.contact.create({ data: { agencyId, name: "Hannah Smith", type: "CLIENT" } });
    const act = await prisma.artist.create({ data: { agencyId, name: `Wedding Band ${stamp}` } });
    const fields = {
      artistId: act.id,
      eventType: "WEDDING",
      promoterId: couple.id,
      date: "2030-06-15",
      setStartTime: "19:00",
      setEndTime: "23:00",
      status: "PENDING",
      fee: "1500",
    };
    const err = await createBooking(undefined, form(fields)).catch((e: Error) => e);
    expect(err instanceof Error ? err.message : err).toMatch(/^REDIRECT \/events\/[^?]+\?made=1#gig-/);
    const e = await prisma.event.findFirstOrThrow({ where: { agencyId, customerId: couple.id }, include: { bookings: true, tasks: true } });
    expect([e.name, e.type, e.date, e.venueId, !!e.plannerToken]).toEqual(["Hannah Smith's wedding", "WEDDING", "2030-06-15", null, true]);
    expect(e.tasks.length).toBeGreaterThan(0);
    expect(e.bookings.map((b) => [b.artistId, b.eventType, b.eventName])).toEqual([[act.id, "WEDDING", "Hannah Smith's wedding"]]);
  });

  it("other types still need a venue, and nothing is made", async () => {
    const { createBooking } = await import("@/actions/bookings");
    const before = await prisma.event.count({ where: { agencyId } });
    const res = await createBooking(undefined, form({ eventType: "GIG", date: "2030-06-16", setStartTime: "19:00", status: "PENDING" }));
    expect(res?.error).toMatch(/^Choose a venue/);
    expect(await prisma.event.count({ where: { agencyId } })).toBe(before);
  });

  it("the quick pop-up makes a wedding too, named as typed, and refuses a repeating one", async () => {
    const { addRotaGig } = await import("@/actions/slots");
    const quick = { eventType: "WEDDING", label: `Sam & Alex ${stamp}`, date: "2030-07-20", startTime: "14:00", endTime: "16:00", fee: "800" };
    const res = await addRotaGig(undefined, form(quick));
    expect(res?.ok).toMatch(/It's a wedding now: "Sam & Alex .*", under Wedding bookings\.$/);
    const e = await prisma.event.findFirstOrThrow({ where: { agencyId, name: quick.label }, include: { bookings: true } });
    expect([e.type, e.date, e.bookings.length]).toEqual(["WEDDING", "2030-07-20", 1]);
    expect((await addRotaGig(undefined, form({ ...quick, repeat: "on", weekly: "on", until: "2030-08-31" })))?.error).toMatch(/one-off/);
  });
});
