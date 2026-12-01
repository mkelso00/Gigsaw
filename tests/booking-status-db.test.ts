import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Changing a booking's status from its page (setBookingStatus) and the edit form (updateBooking) follows the
// rulebook in src/domain/bookings/status.ts: refused changes say why and change nothing, and reopening a
// cancelled gig runs the double-booking check again. Database tests: TEST_DATABASE_URL only.

const state = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/auth", async (orig) => {
  const real = await orig<typeof import("@/lib/auth")>();
  const signedIn = async () => state.user;
  return { ...real, requireUser: signedIn, requireStaff: signedIn, requireAdmin: signedIn };
});

type Db = (typeof import("@/lib/db"))["prisma"];
const empty = undefined as never;
const form = (fields: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const DAY = 86_400_000;
const dayKey = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

describeDb("booking status rules (database)", () => {
  let prisma: Db;
  let agencyId = "";
  let artistId = "";
  let venueId = "";

  const gig = async (offset: number, status: string, time = { arrive: "18:30", setStart: "19:00", setEnd: "21:00" }) => {
    const { createBookingWithReference } = await import("@/lib/bookings");
    const { buildSchedule } = await import("@/lib/schedule");
    return createBookingWithReference(agencyId, {
      ...buildSchedule(dayKey(offset), time, "Europe/London"),
      artistId,
      venueId,
      status,
      timezone: "Europe/London",
      feeMinor: 20000,
      demo: true,
    });
  };
  const statusOf = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    prisma = (await import("@/lib/db")).prisma;
    const t = await createTestAgency(prisma, "status");
    agencyId = t.agency.id;
    state.user = t.user;
    // Demo act and venue: nothing is ever sent.
    artistId = (await prisma.artist.create({ data: { agencyId, name: "Status Quo", demo: true } })).id;
    venueId = (await prisma.venue.create({ data: { agencyId, name: "Status Rooms", demo: true, timezone: "Europe/London" } })).id;
  });

  afterAll(async () => {
    await removeTestAgency(prisma, agencyId);
  });

  it("refuses to take a cancelled gig straight back to Confirmed, and changes nothing", async () => {
    const { setBookingStatus } = await import("@/actions/bookings");
    const b = await gig(10, "CANCELLED");
    expect(await setBookingStatus(b.id, empty, form({ status: "CONFIRMED" }))).toEqual({ error: expect.stringMatching(/Reopen it as Pending/) });
    expect(await statusOf(b.id)).toBe("CANCELLED");
  });

  it("refuses to settle a gig that hasn't happened yet", async () => {
    const { setBookingStatus } = await import("@/actions/bookings");
    const b = await gig(12, "CONFIRMED");
    expect((await setBookingStatus(b.id, empty, form({ status: "SETTLED" })))?.error).toMatch(/hasn't happened yet/);
    expect(await statusOf(b.id)).toBe("CONFIRMED");
  });

  it("asks before reopening a cancelled gig the act has since been booked over, then reopens it on Save anyway", async () => {
    const { setBookingStatus } = await import("@/actions/bookings");
    const cancelled = await gig(14, "CANCELLED");
    // Booked in its place while it was cancelled: the same act, the same evening.
    await gig(14, "CONFIRMED", { arrive: "19:00", setStart: "19:30", setEnd: "21:30" });
    const asked = await setBookingStatus(cancelled.id, empty, form({ status: "PENDING" }));
    expect(asked?.confirm?.title).toMatch(/already booked at that time/);
    expect(await statusOf(cancelled.id)).toBe("CANCELLED");
    expect((await setBookingStatus(cancelled.id, empty, form({ status: "PENDING", confirmed: "yes" })))?.ok).toBe("Now Pending.");
    expect(await statusOf(cancelled.id)).toBe("PENDING");
  });

  it("reopens a cancelled gig without asking when nothing clashes", async () => {
    const { setBookingStatus } = await import("@/actions/bookings");
    const b = await gig(16, "CANCELLED");
    expect((await setBookingStatus(b.id, empty, form({ status: "HOLD" })))?.ok).toBe("Now On hold.");
    expect(await statusOf(b.id)).toBe("HOLD");
  });

  it("doesn't re-ask about a double booking for a change that isn't a reopening", async () => {
    const { setBookingStatus } = await import("@/actions/bookings");
    const a = await gig(18, "PENDING");
    await gig(18, "PENDING", { arrive: "19:00", setStart: "19:30", setEnd: "21:30" });
    expect((await setBookingStatus(a.id, empty, form({ status: "HOLD" })))?.ok).toBe("Now On hold.");
  });

  it("applies the same rules to the edit form", async () => {
    const { updateBooking } = await import("@/actions/bookings");
    const b = await gig(20, "SETTLED");
    const res = await updateBooking(
      b.id,
      empty,
      form({ artistId, venueId, date: dayKey(20), arriveTime: "18:30", setStartTime: "19:00", setEndTime: "21:00", status: "CANCELLED", fee: "200" }),
    );
    expect(res?.error).toMatch(/only go back to Confirmed/);
    expect(await statusOf(b.id)).toBe("SETTLED");
  });
});
