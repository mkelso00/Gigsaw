import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// A deleted (archived) gig leaves the venue's line-up and its calendar feed, and the act's calendar feed; and a
// weekly slot's night whose gig was deleted doesn't come back as "to be confirmed". Database tests: TEST_DATABASE_URL only.

vi.mock("server-only", () => ({}));

type Db = typeof import("@/lib/db");

describeDb("deleted gigs in the feeds (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let stamp = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "delfeed", { defaultTimezone: "Europe/London" });
    agencyId = t.agency.id;
    stamp = t.stamp;
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await prisma.$disconnect();
  });

  it("leaves deleted gigs and their slot nights out of the venue line-up, and out of the act's feed", async () => {
    const { venueLineup } = await import("@/lib/venue-share");
    const { actFeedWhere } = await import("@/lib/act-calendar");
    const { addDaysToKey, localDateKey, zonedToUtc } = await import("@/lib/time");
    const tz = "Europe/London";
    const venue = await prisma.venue.create({ data: { agencyId, name: `Feed Bar ${stamp}`, timezone: tz } });
    const act = await prisma.artist.create({ data: { agencyId, name: `Feed Act ${stamp}` } });
    // A weekly 7pm slot on the weekday three days from now.
    const day = addDaysToKey(localDateKey(new Date(), tz), 3);
    const weekday = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const slot = await prisma.venueSlot.create({ data: { agencyId, venueId: venue.id, weekday, arriveTime: "18:30", startTime: "19:00", endTime: "21:00" } });
    const gig = (date: string, extra: object = {}) =>
      prisma.booking.create({
        data: {
          agencyId,
          reference: `DF-${date}-${Math.random().toString(36).slice(2, 8)}`,
          venueId: venue.id,
          artistId: act.id,
          status: "CONFIRMED",
          timezone: tz,
          arriveBy: zonedToUtc(date, "18:30", tz),
          setStart: zonedToUtc(date, "19:00", tz),
          setEnd: zonedToUtc(date, "21:00", tz),
          ...extra,
        },
      });
    const kept = await gig(addDaysToKey(day, 1));
    const deleted = await gig(day, { slotId: slot.id, archivedAt: new Date() });

    const { days } = await venueLineup(venue, 2);
    const all = days.flatMap(([key, list]) => list.map((e) => ({ key, ...e })));
    expect(all.filter((e) => e.kind === "booking").map((e) => (e as { id: string }).id)).toEqual([kept.id]);
    // The slot's night with the deleted gig isn't "to be confirmed"; the next week's still is.
    expect(all.filter((e) => e.kind === "open").map((e) => e.key)).toEqual([addDaysToKey(day, 7)]);

    const feed = await prisma.booking.findMany({ where: actFeedWhere(agencyId, [act.id]), select: { id: true } });
    expect(feed.map((b) => b.id)).toEqual([kept.id]);
    expect(feed.map((b) => b.id)).not.toContain(deleted.id);
  });
});
