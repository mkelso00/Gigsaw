import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Act reviews end to end (src/actions/reviews.ts, src/lib/reviews-server.ts): the customer rates the acts from
// their link, changes it later, the team hears once, and the rating and shareable comments come out for proposals.
// Database tests: TEST_DATABASE_URL only.

type Sent = { to: string; subject: string; email: { title: string; rows?: [string, string][] } };
const state = vi.hoisted(() => ({ user: null as unknown, sent: [] as Sent[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", async (orig) => {
  const real = await orig<typeof import("@/lib/auth")>();
  const signedIn = async () => state.user;
  return { ...real, requireUser: signedIn, requireStaff: signedIn, requireAdmin: signedIn };
});
vi.mock("@/lib/messaging", async (orig) => {
  const real = await orig<typeof import("@/lib/messaging")>();
  return {
    ...real,
    sendEmail: async (m: Parameters<typeof real.sendEmail>[0]) => {
      state.sent.push(m as never);
      return "SENT";
    },
  };
});

type Db = typeof import("@/lib/db");

describeDb("act reviews (database)", () => {
  let prisma: Db["prisma"];
  let actions: typeof import("@/actions/reviews");
  let server: typeof import("@/lib/reviews-server");
  let agencyId = "";
  let otherAgencyId = "";
  let band = "";
  let dj = "";
  let spare = "";
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const leadEmail = `lead-${stamp}@reviews.gigsaw.invalid`;
  let n = 0;

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    actions = await import("@/actions/reviews");
    server = await import("@/lib/reviews-server");
    const t = await createTestAgency(prisma, "reviews", { agencyName: "Review Test Music" });
    agencyId = t.agency.id;
    state.user = { ...t.admin, agencyId, role: "ADMIN", name: "Admin" };
    otherAgencyId = (await createTestAgency(prisma, "reviews-other")).agency.id;
    band = (await prisma.artist.create({ data: { agencyId, name: "The Review Band" } })).id;
    dj = (await prisma.artist.create({ data: { agencyId, name: "DJ Review" } })).id;
    spare = (await prisma.artist.create({ data: { agencyId, name: "Not On It" } })).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, otherAgencyId);
    await prisma.$disconnect();
  });

  /** A wedding `days` from today (London) with the band and DJ on it, and its review link. */
  const wedding = async (days: number, opts: { cancelDj?: boolean } = {}) => {
    const i = ++n;
    const lead = await prisma.user.create({ data: { email: `${i}-${leadEmail}`, name: "Lee Lead", passwordHash: "x", role: "AGENT", agencyId } });
    const couple = await prisma.contact.create({ data: { agencyId, type: "CLIENT", name: `Hannah Couple${i}`, email: `c${i}-${stamp}@reviews.gigsaw.invalid` } });
    const d = new Date(Date.now() + days * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    const e = await prisma.event.create({ data: { agencyId, name: `Wedding ${i} ${stamp}`, type: "WEDDING", date, customerId: couple.id, agentId: lead.id } });
    for (const [artistId, status] of [
      [band, "CONFIRMED"],
      [dj, opts.cancelDj ? "CANCELLED" : "CONFIRMED"],
    ] as const) {
      await prisma.booking.create({
        data: {
          agencyId,
          reference: `RV-${i}-${artistId.slice(-4)}-${stamp}`,
          eventId: e.id,
          artistId,
          status,
          arriveBy: d,
          setStart: d,
        },
      });
    }
    const token = await server.ensureReviewToken(e.id);
    return { e, token, leadEmail: `${i}-${leadEmail}` };
  };

  const send = (token: string, fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return actions.submitReviews(token, undefined, f);
  };

  it("makes one review link per event and keeps it", async () => {
    const { e, token } = await wedding(-1);
    expect(server.looksLikeReviewToken(token)).toBe(true);
    expect(await server.ensureReviewToken(e.id)).toBe(token);
  });

  it("offers the acts on the event's live gigs only", async () => {
    const { e } = await wedding(-1, { cancelDj: true });
    expect((await server.actsToReview(e.id)).map((a) => a.name)).toEqual(["The Review Band"]);
  });

  it("saves the stars and words, tells the lead agent once, and lets the couple change them", async () => {
    const { e, token, leadEmail } = await wedding(-1);
    state.sent = [];
    const r = await send(token, {
      [`rating:${band}`]: "5",
      [`comment:${band}`]: "Packed dance floor",
      [`rating:${dj}`]: "3",
      [`rating:${spare}`]: "1", // not on this wedding: ignored
      name: "Hannah Couple",
      canShare: "on",
    });
    expect(r?.error).toBeUndefined();
    const saved = await prisma.actReview.findMany({ where: { eventId: e.id }, orderBy: { rating: "desc" } });
    expect(saved.map((x) => [x.artistId, x.rating, x.comment, x.name, x.canShare])).toEqual([
      [band, 5, "Packed dance floor", "Hannah Couple", true],
      [dj, 3, "", "Hannah Couple", true],
    ]);
    const mail = state.sent.filter((m) => m.to === leadEmail);
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toBe(`${e.name}: rated 4.0 out of 5`);

    // Changing it: same rows, no second email.
    state.sent = [];
    await send(token, { [`rating:${band}`]: "4", [`comment:${band}`]: "Great", [`rating:${dj}`]: "5", name: "Hannah" });
    const after = await prisma.actReview.findMany({ where: { eventId: e.id } });
    expect(after).toHaveLength(2);
    expect(after.find((x) => x.artistId === band)).toMatchObject({ rating: 4, comment: "Great", canShare: false });
    expect(state.sent).toHaveLength(0);
  });

  it("won't take a review before the day, or from a made-up link", async () => {
    const { token } = await wedding(3);
    expect((await send(token, { [`rating:${band}`]: "5" }))?.error).toMatch(/once the day has been/);
    expect((await send("x".repeat(24), { [`rating:${band}`]: "5" }))?.error).toMatch(/isn't valid/);
    expect((await send("short", { [`rating:${band}`]: "5" }))?.error).toMatch(/isn't valid/);
  });

  it("gives each act's rating, and only comments they said we could share, 4 stars up, not hidden", async () => {
    const ratings = await server.ratingsFor(agencyId, [band, dj, spare]);
    expect(ratings.has(spare)).toBe(false);
    expect(ratings.get(band)?.count).toBeGreaterThan(0);
    // Another business never sees these.
    expect((await server.ratingsFor(otherAgencyId, [band])).size).toBe(0);

    const { e, token } = await wedding(-2);
    await send(token, { [`rating:${band}`]: "5", [`comment:${band}`]: "The best band we've heard", name: "Priya Patel", canShare: "on" });
    const quotes = await server.quotesFor(agencyId, [band], 2);
    expect(quotes.get(band)?.map((q) => q.text)).toContain("The best band we've heard");
    const q = quotes.get(band)!.find((x) => x.text === "The best band we've heard")!;
    expect(q.who).toMatch(/^Priya, wedding, /);
    expect(q.who).not.toContain("Patel");

    // Staff hide it: gone from proposals, stars still count.
    const review = await prisma.actReview.findUniqueOrThrow({ where: { eventId_artistId: { eventId: e.id, artistId: band } } });
    const before = (await server.ratingsFor(agencyId, [band])).get(band)!.count;
    await actions.setReviewHidden(review.id, true);
    expect((await server.quotesFor(agencyId, [band], 5)).get(band)?.map((x) => x.text) ?? []).not.toContain("The best band we've heard");
    expect((await server.ratingsFor(agencyId, [band])).get(band)!.count).toBe(before);
    await actions.setReviewHidden(review.id, false);
    expect((await server.quotesFor(agencyId, [band], 5)).get(band)?.map((x) => x.text)).toContain("The best band we've heard");
  });
});
