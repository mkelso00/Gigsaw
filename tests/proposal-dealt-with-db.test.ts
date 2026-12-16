import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// A proposal the customer has just accepted is flagged as new (menu, dashboard, Accepted tab) until someone in the
// team opens it or its wedding (src/lib/accepted-seen.ts). No button to press. Database tests: TEST_DATABASE_URL only.

const staff = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {} }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireStaff: async () => staff.user,
  requireAdmin: async () => staff.user,
}));

type Db = typeof import("@/lib/db");

describeDb("newly accepted proposals (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let otherAgencyId = "";
  let n = 0;

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "dealtwith");
    agencyId = t.agency.id;
    staff.user = t.user;
    otherAgencyId = (await createTestAgency(prisma, "dealtwith2")).agency.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, otherAgencyId);
    await prisma.$disconnect();
  });

  const proposal = (agency: string, status = "ACCEPTED") =>
    prisma.quote.create({
      data: {
        agencyId: agency,
        number: `QD-${++n}-${Date.now()}`,
        title: "Hannah & Sam's wedding",
        status,
        answeredAt: status === "ACCEPTED" ? new Date() : null,
        token: randomBytes(24).toString("base64url"),
      },
    });
  const newCount = async (agency: string) => {
    const { NEW_ACCEPTED } = await import("@/lib/proposals");
    return prisma.quote.count({ where: { agencyId: agency, ...NEW_ACCEPTED } });
  };

  it("flags an accepted proposal until someone opens it", async () => {
    const { markAcceptedSeen } = await import("@/lib/accepted-seen");
    const q = await proposal(agencyId);
    await proposal(agencyId, "SENT");
    expect(await newCount(agencyId)).toBe(1);

    expect(await markAcceptedSeen(staff.user as { id: string; agencyId: string }, { quoteId: q.id })).toBe(true);
    expect(await newCount(agencyId)).toBe(0);
    const done = await prisma.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(done.dealtWithById).toBe((staff.user as { id: string }).id);
    expect(await prisma.activity.count({ where: { entityId: q.id, action: "opened the accepted proposal" } })).toBe(1);
    // Opening it again changes nothing.
    expect(await markAcceptedSeen(staff.user as { id: string; agencyId: string }, { quoteId: q.id })).toBe(false);
  });

  it("opening the wedding it booked counts too", async () => {
    const { markAcceptedSeen } = await import("@/lib/accepted-seen");
    const event = await prisma.event.create({ data: { agencyId, name: "Seen wedding", date: "2027-06-05", type: "WEDDING" } });
    const q = await proposal(agencyId);
    await prisma.quote.update({ where: { id: q.id }, data: { eventId: event.id } });
    await markAcceptedSeen(staff.user as { id: string; agencyId: string }, { eventId: event.id });
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).dealtWithAt).not.toBeNull();
  });

  it("can't touch another business's proposal", async () => {
    const { markAcceptedSeen } = await import("@/lib/accepted-seen");
    const theirs = await proposal(otherAgencyId);
    await markAcceptedSeen(staff.user as { id: string; agencyId: string }, { quoteId: theirs.id });
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: theirs.id } })).dealtWithAt).toBeNull();
  });
});
