import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Acts' public pages (src/lib/act-showcase-server.ts and src/actions/act-showcase.ts): which acts the public sees,
// staff previews, unique addresses within a business, and that nothing private is ever loaded for a customer.

const staff = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireStaff: async () => staff.user,
}));

type Db = typeof import("@/lib/db");
type Server = typeof import("@/lib/act-showcase-server");

describeDb("acts' public pages (database)", () => {
  let prisma: Db["prisma"];
  let srv: Server;
  let agencyId = "";
  let otherAgencyId = "";
  let n = 0;

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    srv = await import("@/lib/act-showcase-server");
    const t = await createTestAgency(prisma, "showcase");
    agencyId = t.agency.id;
    staff.user = t.user;
    otherAgencyId = (await createTestAgency(prisma, "showcase2")).agency.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, otherAgencyId);
    await prisma.$disconnect();
  });

  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const newAct = (name: string, data: Record<string, unknown> = {}, inAgency = agencyId) =>
    prisma.artist.create({
      data: {
        agencyId: inAgency,
        name: `${name} ${++n}`,
        email: "act@example.com",
        phone: "07700900000",
        notes: "Private note",
        usualFeeMinor: 40000,
        bankAccountNumber: "12345678",
        ...data,
      },
    });
  const save = async (artistId: string, fields: Record<string, string>) => {
    const { saveActShowcase } = await import("@/actions/act-showcase");
    return saveActShowcase(artistId, undefined, form(fields));
  };

  it("saves a page and shows it to the public only once it's switched on", async () => {
    const a = await newAct("Soul Band");
    expect(await save(a.id, { headline: "Party band", priceFrom: "1500", videoUrl: "youtu.be/dQw4w9WgXcQ", showcaseSlug: `soul-band-${n}` })).toEqual({
      ok: "Public page saved.",
    });
    const saved = await prisma.artist.findUniqueOrThrow({ where: { id: a.id } });
    expect(saved).toMatchObject({ headline: "Party band", priceFromMinor: 150000, videoUrl: "https://youtu.be/dQw4w9WgXcQ", showcaseOn: false });
    expect(saved.usualFeeMinor).toBe(40000); // the act's own fee is untouched

    expect(await srv.publicAct(agencyId, saved.showcaseSlug!)).toBeNull();
    expect((await srv.publicAct(agencyId, saved.showcaseSlug!, true))?.id).toBe(a.id); // staff preview
    expect((await srv.publicActs(agencyId)).map((x) => x.id)).not.toContain(a.id);

    await save(a.id, { showcaseOn: "on", headline: "Party band", showcaseSlug: saved.showcaseSlug! });
    expect((await srv.publicAct(agencyId, saved.showcaseSlug!))?.id).toBe(a.id);
    expect((await srv.publicActs(agencyId)).map((x) => x.id)).toContain(a.id);
    expect((await srv.publicSlugs(agencyId)).get(a.id)).toBe(saved.showcaseSlug);
  });

  it("never loads anything private for a customer", async () => {
    const a = await newAct("Private Duo", { showcaseOn: true, showcaseSlug: `private-duo-${n + 1}` });
    const seen = (await srv.publicAct(agencyId, a.showcaseSlug!)) as Record<string, unknown>;
    for (const key of ["email", "phone", "notes", "usualFeeMinor", "bankAccountNumber", "agencyId", "calendarToken"]) {
      expect(seen).not.toHaveProperty(key);
    }
    const onProposal = (await srv.showcasesFor(agencyId, [a.id])).get(a.id) as Record<string, unknown>;
    expect(onProposal).not.toHaveProperty("usualFeeMinor");
    expect(onProposal).not.toHaveProperty("email");
  });

  it("keeps removed acts and demo acts off the public pages", async () => {
    const removed = await newAct("Gone", { showcaseOn: true, showcaseSlug: `gone-${n + 1}`, archivedAt: new Date() });
    const demo = await newAct("Demo", { showcaseOn: true, showcaseSlug: `demo-${n + 1}`, demo: true });
    const ids = (await srv.publicActs(agencyId)).map((x) => x.id);
    expect(ids).not.toContain(removed.id);
    expect(ids).not.toContain(demo.id);
    expect(await srv.publicAct(agencyId, removed.showcaseSlug!)).toBeNull();
    expect(await srv.publicAct(agencyId, removed.showcaseSlug!, true)).toBeNull();
    // A removed act can't be switched on.
    expect(await save(removed.id, { showcaseOn: "on" })).toEqual({ error: expect.stringMatching(/removed/) });
  });

  it("gives each act its own address in a business, and leaves other businesses alone", async () => {
    const one = await newAct("Twin");
    const two = await newAct("Twin");
    const elsewhere = await newAct("Twin", {}, otherAgencyId);
    const wanted = `the-twins-${n}`;
    await prisma.artist.update({ where: { id: elsewhere.id }, data: { showcaseSlug: wanted } });
    expect(await save(one.id, { showcaseSlug: wanted })).toEqual({ ok: "Public page saved." });
    expect(await save(two.id, { showcaseSlug: wanted })).toEqual({ ok: expect.stringContaining(`"${wanted}-2"`) });
    // Saving again keeps the act's own address rather than moving it on.
    expect(await save(one.id, { showcaseSlug: wanted })).toEqual({ ok: "Public page saved." });
    expect((await prisma.artist.findUniqueOrThrow({ where: { id: two.id } })).showcaseSlug).toBe(`${wanted}-2`);
    // Another business's act with the same address is never shown.
    expect(await srv.publicAct(otherAgencyId, wanted, true)).toMatchObject({ id: elsewhere.id });
    expect((await srv.publicAct(agencyId, wanted, true))?.id).toBe(one.id);
  });

  it("refuses to save another business's act", async () => {
    const theirs = await newAct("Theirs", {}, otherAgencyId);
    expect(await save(theirs.id, { headline: "Mine now" })).toEqual({ error: "Act not found" });
    expect((await prisma.artist.findUniqueOrThrow({ where: { id: theirs.id } })).headline).toBe("");
  });

  it("finds a business by its enquiry form address, and not once it's suspended", async () => {
    const slug = `showcase-biz-${Date.now().toString(36)}`;
    await prisma.settings.update({ where: { agencyId }, data: { enquirySlug: slug } });
    expect((await srv.publicBusiness(slug))?.agencyId).toBe(agencyId);
    await prisma.agency.update({ where: { id: agencyId }, data: { status: "SUSPENDED" } });
    // publicBusiness is cached per request in the app; outside one, each call reads afresh.
    expect(await srv.publicBusiness(slug)).toBeNull();
    await prisma.agency.update({ where: { id: agencyId }, data: { status: "ACTIVE" } });
    expect(await srv.publicBusiness("Not A Slug!")).toBeNull();
  });
});
