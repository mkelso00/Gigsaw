import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Deleting a person or an act so it never shows when booking again (src/lib/act-remove.ts): acts with no bookings are
// deleted, acts with past bookings are archived (their past gigs keep the name), acts with gigs to come are kept.

const staff = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {} }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireAdmin: async () => staff.user,
  requireStaff: async () => staff.user,
}));

type Db = typeof import("@/lib/db");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describeDb("removing people and acts for good (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let n = 0;

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "actremove", { defaultTimezone: "Europe/London" });
    agencyId = t.agency.id;
    staff.user = t.user;
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await prisma.$disconnect();
  });

  const form = (fields: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const gig = (artistId: string, daysFromNow: number, status = "CONFIRMED") => {
    const setStart = new Date(Date.now() + daysFromNow * DAY);
    return prisma.booking.create({
      data: { agencyId, reference: `AR-${++n}-${Date.now()}`, artistId, status, arriveBy: setStart, setStart, setEnd: new Date(setStart.getTime() + 2 * HOUR) },
    });
  };
  const soloPerson = async (name: string) => {
    const [firstName, surname] = name.split(" ");
    const person = await prisma.person.create({ data: { agencyId, firstName, surname: `${surname} ${++n}` } });
    const act = await prisma.artist.create({ data: { agencyId, name: `${name} ${n}` } });
    await prisma.personAct.create({ data: { personId: person.id, artistId: act.id } });
    return { person, act };
  };
  const offered = async () => {
    const { bookingFormOptions } = await import("@/lib/options");
    return (await bookingFormOptions(agencyId)).artists.map((a) => a.id);
  };

  it("deleting a person (ticked) removes their solo act: archived with its past gig, gone from the pickers", async () => {
    const { deletePerson } = await import("@/actions/people");
    const { person, act } = await soloPerson("Adam Eade");
    const past = await gig(act.id, -30);
    expect(await offered()).toContain(act.id);
    expect(await deletePerson(person.id, {}, form({ removeActs: "on" }))).toBeUndefined();
    expect(await prisma.person.findUnique({ where: { id: person.id } })).toBeNull();
    expect((await prisma.artist.findUniqueOrThrow({ where: { id: act.id } })).archivedAt).not.toBeNull();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: past.id } })).artistId).toBe(act.id);
    expect(await offered()).not.toContain(act.id);
    // Editing that old booking still shows its act, so saving doesn't take it off.
    const { bookingFormOptions } = await import("@/lib/options");
    expect((await bookingFormOptions(agencyId, act.id)).artists.map((a) => a.id)).toContain(act.id);
  });

  it("an act that never played is deleted outright, and comes off the weekly rota", async () => {
    const { deleteArtist } = await import("@/actions/crm");
    const act = await prisma.artist.create({ data: { agencyId, name: `Never played ${++n}` } });
    await deleteArtist(act.id, {});
    expect(await prisma.artist.findUnique({ where: { id: act.id } })).toBeNull();

    const regular = await prisma.artist.create({ data: { agencyId, name: `Regular ${++n}` } });
    await gig(regular.id, -7);
    const venue = await prisma.venue.create({ data: { agencyId, name: `Rota Hall ${n}`, timezone: "Europe/London" } });
    const slot = await prisma.venueSlot.create({
      data: { agencyId, venueId: venue.id, weekday: 3, arriveTime: "19:30", startTime: "20:00", endTime: "22:00", artistId: regular.id },
    });
    await deleteArtist(regular.id, {});
    expect((await prisma.artist.findUniqueOrThrow({ where: { id: regular.id } })).archivedAt).not.toBeNull();
    expect((await prisma.venueSlot.findUniqueOrThrow({ where: { id: slot.id } })).artistId).toBeNull();
  });

  it("refuses while the act has gigs to come, for the act and for its person", async () => {
    const { deleteArtist } = await import("@/actions/crm");
    const { deletePerson } = await import("@/actions/people");
    const { person, act } = await soloPerson("Busy Singer");
    await gig(act.id, 14);
    expect(await deleteArtist(act.id, {})).toMatchObject({ error: expect.stringContaining("1 upcoming booking") });
    expect(await deletePerson(person.id, {}, form({ removeActs: "on" }))).toMatchObject({ error: expect.stringContaining("upcoming") });
    expect(await prisma.person.findUnique({ where: { id: person.id } })).not.toBeNull();
    expect((await prisma.artist.findUniqueOrThrow({ where: { id: act.id } })).archivedAt).toBeNull();
  });

  it("unticked, the act stays; and a removed act can be brought back", async () => {
    const { deletePerson } = await import("@/actions/people");
    const { deleteArtist, restoreArtist } = await import("@/actions/crm");
    const { person, act } = await soloPerson("Kept Act");
    await deletePerson(person.id, {}, form());
    expect(await offered()).toContain(act.id);
    await gig(act.id, -3);
    await deleteArtist(act.id, {});
    expect(await offered()).not.toContain(act.id);
    await restoreArtist(act.id);
    expect(await offered()).toContain(act.id);
  });
});
