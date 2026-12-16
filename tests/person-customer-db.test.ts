import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// People brought in from Overture as plain people become private customers (src/lib/person-customer.ts), so they
// can be the customer on a wedding: details copied, notes kept, an existing customer with the same email reused, and
// the person removed unless they're also in an act (or similar). Database tests: TEST_DATABASE_URL only.

vi.mock("server-only", () => ({}));

type Db = typeof import("@/lib/db");

describeDb("making people private customers (database)", () => {
  let prisma: Db["prisma"];
  let make: typeof import("@/lib/person-customer").makePeopleCustomers;
  let agencyId = "";
  let otherId = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    ({ makePeopleCustomers: make } = await import("@/lib/person-customer"));
    agencyId = (await createTestAgency(prisma, "personcust")).agency.id;
    otherId = (await createTestAgency(prisma, "personcust2")).agency.id;
  });

  afterAll(async () => {
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, otherId);
  });

  it("copies their details and notes onto a new private customer, and they leave People", async () => {
    const p = await prisma.person.create({
      data: {
        agencyId,
        firstName: "Caitlin",
        surname: "Croft",
        email: "caitlin@example.test",
        phone: "07700900111",
        address: "1 High St",
        notes: "Wedding 2027",
        importRef: "ov-1",
      },
    });
    const [r] = await make(agencyId, [p.id], null);
    expect(r).toMatchObject({ name: "Caitlin Croft", kept: false, reused: false });
    const c = await prisma.contact.findUniqueOrThrow({ where: { id: r.contactId }, include: { notes: true } });
    expect(c).toMatchObject({
      agencyId,
      type: "CLIENT",
      name: "Caitlin Croft",
      email: "caitlin@example.test",
      phone: "07700900111",
      address: "1 High St",
      importRef: "ov-1",
    });
    expect(c.notes.map((n) => n.body)).toEqual(["Wedding 2027"]);
    expect(await prisma.person.count({ where: { id: p.id } })).toBe(0);
  });

  it("uses a private customer already on file with the same email, filling in only what's missing", async () => {
    const existing = await prisma.contact.create({ data: { agencyId, type: "CLIENT", name: "Sam Lee", email: "Sam@Example.test", phone: "" } });
    const p = await prisma.person.create({ data: { agencyId, firstName: "Sam", surname: "Lee", email: "sam@example.test", phone: "07700900222" } });
    const [r] = await make(agencyId, [p.id], null);
    expect(r).toMatchObject({ contactId: existing.id, reused: true });
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: existing.id } })).phone).toBe("07700900222");
    expect(await prisma.contact.count({ where: { agencyId, email: { equals: "sam@example.test", mode: "insensitive" } } })).toBe(1);
  });

  it("keeps someone who's in an act as a person too", async () => {
    const act = await prisma.artist.create({ data: { agencyId, name: "Test Act" } });
    const p = await prisma.person.create({ data: { agencyId, firstName: "Jo", surname: "Band", acts: { create: { artistId: act.id } } } });
    const [r] = await make(agencyId, [p.id], null);
    expect(r.kept).toBe(true);
    expect(await prisma.person.count({ where: { id: p.id } })).toBe(1);
    expect(await prisma.contact.count({ where: { id: r.contactId, type: "CLIENT" } })).toBe(1);
  });

  it("pressing twice for someone kept as a person never makes a second customer, even with no email", async () => {
    const act = await prisma.artist.create({ data: { agencyId, name: "Twice Act" } });
    const p = await prisma.person.create({ data: { agencyId, firstName: "Kim", surname: "Twice", acts: { create: { artistId: act.id } } } });
    const [a] = await make(agencyId, [p.id], null);
    const [b] = await make(agencyId, [p.id], null);
    expect(b.contactId).toBe(a.contactId);
    expect(await prisma.contact.count({ where: { agencyId, name: "Kim Twice" } })).toBe(1);
  });

  it("never touches another business's people", async () => {
    const p = await prisma.person.create({ data: { agencyId: otherId, firstName: "Not", surname: "Ours" } });
    expect(await make(agencyId, [p.id], null)).toEqual([]);
    expect(await prisma.person.count({ where: { id: p.id } })).toBe(1);
  });
});
