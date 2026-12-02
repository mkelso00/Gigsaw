import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Splitting an act's pay between its people by percentage, in the database (src/lib/pay-split.ts, src/actions/pay-split.ts,
// src/lib/act-invoices.ts, src/lib/pay-run-server.ts): no split is exactly as before; the act's split makes one invoice
// per share, adding up to the fee to the penny; a gig's own split wins; a stand-in gets the share of the member they
// replace; an unclear line-up holds the invoices and the sign-off; each person sees only their own share; the pay run
// pays each person on their own; changing the split replaces unpaid invoices; and each share is its own bill in Xero.
// Runs only against the test database:
//   TEST_DATABASE_URL=postgresql://…/gigsaw_test npx vitest run tests/pay-split-db.test.ts

const staff = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {} }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireStaff: async () => staff.user,
  requireAdmin: async () => staff.user,
  requireUser: async () => staff.user,
}));
vi.mock("@/lib/calendar-sync/queue", () => ({ queueCalendarSync: () => {} }));

// A week well in the past (AUTO mode: invoices are made by hand for it, so the scheduler never does).
const WEEK = "2026-05-04";
const at = (iso: string) => new Date(iso);

describeDb("splitting an act's pay (database)", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let lib: typeof import("@/lib/act-invoices");
  let actions: typeof import("@/actions/pay-split");
  let server: typeof import("@/lib/pay-run-server");
  let calendar: typeof import("@/lib/act-calendar");
  let agencyId = "";
  let signOffAgencyId = "";
  let ref = 0;
  const empty = undefined as never;
  const tz = "Europe/London";

  const details = (n: number) => ({
    address: `${n} High Street\nLeeds`,
    bankAccountName: `ACCOUNT ${n}`,
    bankSortCode: "12-34-56",
    bankAccountNumber: `1234567${n}`,
    detailsCompletedAt: new Date(),
  });
  const people: Record<"ann" | "ben" | "cat" | "dan" | "xena" | "yan", { id: string }> = {
    ann: { id: "" },
    ben: { id: "" },
    cat: { id: "" },
    dan: { id: "" },
    xena: { id: "" },
    yan: { id: "" },
  };
  let act = { id: "" };
  // The gigs made below, for the tests after them.
  const gigs = { quarters: "", own: "", dep: "" };
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    return f;
  };
  /** A finished gig in WEEK for the act, £400 to the act unless said otherwise. */
  const gig = (day: number, over: Record<string, unknown> = {}, agency = agencyId, artistId = act.id) => {
    const setStart = at(`2026-05-0${day}T19:00:00Z`);
    return prisma.booking.create({
      data: {
        agencyId: agency,
        reference: `PS-${++ref}`,
        artistId,
        status: "CONFIRMED",
        dealType: "BUY_SELL",
        arriveBy: new Date(setStart.getTime() - 3_600_000),
        setStart,
        setEnd: new Date(setStart.getTime() + 2 * 3_600_000),
        feeMinor: 60_000,
        artistFeeMinor: 40_000,
        ...over,
      },
    });
  };
  const live = (bookingId: string) => prisma.actInvoice.findMany({ where: { liveBookingId: bookingId }, orderBy: { seq: "asc" } });
  const quarters = () => ({
    mode: "split",
    [`pct_${people.ann.id}`]: "25",
    [`pct_${people.ben.id}`]: "25",
    [`pct_${people.cat.id}`]: "25",
    [`pct_${people.dan.id}`]: "25",
  });
  const lineup = (bookingId: string, changes: [keyof typeof people, "IN" | "OUT"][]) =>
    prisma.bookingLineup.createMany({ data: changes.map(([p, change]) => ({ bookingId, personId: people[p].id, change })) });

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    lib = await import("@/lib/act-invoices");
    actions = await import("@/actions/pay-split");
    server = await import("@/lib/pay-run-server");
    calendar = await import("@/lib/act-calendar");
    const a = await createTestAgency(prisma, "paysplit", { agencyName: "Suave Agency", actInvoiceMode: "AUTO" });
    agencyId = a.agency.id;
    staff.user = { ...a.user, name: "Tom" };
    const names = { ann: "Ann", ben: "Ben", cat: "Cat", dan: "Dan", xena: "Xena", yan: "Yan" } as const;
    let n = 0;
    for (const key of Object.keys(names) as (keyof typeof names)[]) {
      people[key] = await prisma.person.create({
        data: { agencyId, firstName: names[key], surname: "Slap", email: `${key}@paysplit.invalid`, ...details(++n) },
      });
    }
    act = await prisma.artist.create({
      data: {
        agencyId,
        name: "The Slapbacks",
        leadPersonId: people.ann.id,
        members: { create: (["ann", "ben", "cat", "dan"] as const).map((k) => ({ personId: people[k].id })) },
      },
    });
  });

  afterAll(async () => {
    await removeTestAgency(prisma, agencyId);
    await removeTestAgency(prisma, signOffAgencyId);
    await prisma.$disconnect();
  });

  it("with no split, makes one invoice to the band's lead for the whole fee, exactly as before", async () => {
    const b = await gig(4);
    expect(await lib.issueActInvoice(b.id, { byHand: true })).toEqual({ number: expect.stringMatching(/^SB-\d{4}$/) });
    const [inv, ...more] = await live(b.id);
    expect(more).toEqual([]);
    expect(inv).toMatchObject({ payeePersonId: people.ann.id, payeeName: "Ann Slap", netMinor: 40_000, shareBp: null, liveKey: b.id });
    expect(inv.description).toMatch(/^Live performance by The Slapbacks/);
  });

  it("checks a split adds up to 100% before saving it", async () => {
    const r = await actions.saveActPaySplit(act.id, empty, form({ ...quarters(), [`pct_${people.dan.id}`]: "15" }));
    expect(r).toEqual({ error: "The shares add up to 90%. They need to add up to 100%." });
    expect(await prisma.actPayShare.count({ where: { artistId: act.id } })).toBe(0);
  });

  it("with the act's split of 25% each, makes four invoices, one to each member, adding up to the fee to the penny", async () => {
    expect(await actions.saveActPaySplit(act.id, empty, form(quarters()))).toEqual({
      ok: "The Slapbacks's pay is now split Ann Slap 25%, Ben Slap 25%, Cat Slap 25%, Dan Slap 25%.",
    });
    const b = await gig(5, { artistFeeMinor: 100_003 });
    gigs.quarters = b.id;
    const r = await lib.issueActInvoice(b.id, { byHand: true });
    expect(r).toMatchObject({ numbers: expect.any(Array) });
    const invoices = await live(b.id);
    expect(invoices).toHaveLength(4);
    expect(new Set(invoices.map((i) => i.payeePersonId))).toEqual(new Set([people.ann.id, people.ben.id, people.cat.id, people.dan.id]));
    expect(invoices.reduce((t, i) => t + i.netMinor, 0)).toBe(100_003);
    expect(invoices.map((i) => i.netMinor).sort()).toEqual([25_000, 25_000, 25_000, 25_003]);
    // Numbered one after another, each its own, with that person's own bank details on it.
    const seqs = invoices.map((i) => i.seq);
    expect(seqs).toEqual([seqs[0], seqs[0] + 1, seqs[0] + 2, seqs[0] + 3]);
    expect(new Set(invoices.map((i) => i.number)).size).toBe(4);
    for (const i of invoices) {
      const p = await prisma.person.findUniqueOrThrow({ where: { id: i.payeePersonId! } });
      expect(i).toMatchObject({
        shareBp: 2500,
        liveKey: `${b.id}:${p.id}`,
        bankAccountNumber: p.bankAccountNumber,
        payeeName: `${p.firstName} Slap`,
        status: "ISSUED",
      });
      // Never the percentage or the band's fee: that would say what the others are paid.
      expect(i.description).toMatch(/^Share of the fee for live performance by The Slapbacks/);
      expect(i.description).not.toMatch(/25|1,000/);
    }
    // Asking again makes nothing more.
    expect(await lib.issueActInvoice(b.id, { byHand: true })).toEqual({ skipped: "Already invoiced" });
  });

  it("uses the gig's own split instead of the act's when it has one", async () => {
    const b = await gig(6);
    gigs.own = b.id;
    const r = await actions.saveGigPaySplit(b.id, empty, form({ mode: "split", [`pct_${people.ann.id}`]: "60", [`pct_${people.ben.id}`]: "40" }));
    expect(r).toEqual({ ok: "This gig's pay is now split Ann Slap 60%, Ben Slap 40%." });
    await lib.issueActInvoice(b.id, { byHand: true });
    const invoices = await live(b.id);
    expect(invoices.map((i) => [i.payeePersonId, i.netMinor, i.shareBp])).toEqual(
      expect.arrayContaining([
        [people.ann.id, 24_000, 6000],
        [people.ben.id, 16_000, 4000],
      ]),
    );
    expect(invoices).toHaveLength(2);
  });

  it("gives a stand-in the share of the member they replace, and the absent member nothing", async () => {
    const b = await gig(7);
    gigs.dep = b.id;
    await lineup(b.id, [
      ["ben", "OUT"],
      ["xena", "IN"],
    ]);
    await lib.issueActInvoice(b.id, { byHand: true });
    const invoices = await live(b.id);
    expect(invoices.map((i) => i.payeePersonId).sort()).toEqual([people.ann.id, people.cat.id, people.dan.id, people.xena.id].sort());
    expect(invoices.find((i) => i.payeePersonId === people.xena.id)).toMatchObject({
      netMinor: 10_000,
      shareBp: 2500,
      artistId: act.id,
      payeeName: "Xena Slap",
    });
    expect(invoices.some((i) => i.payeePersonId === people.ben.id)).toBe(false);
  });

  it("shows each person only their own share: their invoices, their gig and their calendar", async () => {
    const b = gigs.quarters;
    const dep = gigs.dep;
    const seen = async (personId: string | null, artistId: string | null = null) => {
      const where = await lib.invoiceWhereForLogin({ agencyId, personId, artistId });
      return where ? prisma.actInvoice.findMany({ where: { AND: [where, { liveBookingId: { in: [b, dep] } }] } }) : [];
    };
    for (const p of [people.ann, people.cat]) {
      const mine = await seen(p.id);
      expect(mine).toHaveLength(2);
      expect(mine.every((i) => i.payeePersonId === p.id)).toBe(true);
    }
    // Ben was off the stand-in gig: only the other one is his. Xena only has the one she stood in on.
    expect((await seen(people.ben.id)).map((i) => i.liveBookingId)).toEqual([b]);
    expect((await seen(people.xena.id)).map((i) => i.liveBookingId)).toEqual([dep]);
    // The band's own login sees none of its members' invoices.
    expect(await seen(null, act.id)).toEqual([]);

    // Their calendar: "Your share" and nothing else, a stand-in too; nothing for the member who's off.
    const gigRow = await prisma.booking.findUniqueOrThrow({ where: { id: dep }, select: calendar.ACT_FEED_SELECT });
    const said = (personId: string) =>
      calendar.actFeedDescription(gigRow, { baseUrl: "http://x", viewer: { ownActIds: [act.id], person: true, personId }, planExtras: [] });
    expect(said(people.ann.id)).toContain("Your share: £100.00");
    expect(said(people.xena.id)).toContain("Your share: £100.00");
    expect(said(people.ben.id)).not.toMatch(/£|fee|share/i);
    for (const p of [people.ann.id, people.xena.id]) expect(said(p)).not.toMatch(/£400|Fee for/);
    // The act's own login sees the act's fee, as before.
    expect(calendar.actFeedDescription(gigRow, { baseUrl: "http://x", viewer: { ownActIds: [act.id], person: false }, planExtras: [] })).toContain(
      "Your fee: £400.00",
    );
  });

  it("holds a gig whose line-up doesn't say who replaces whom, until it has its own split", async () => {
    const b = await gig(8);
    await lineup(b.id, [
      ["ben", "OUT"],
      ["xena", "IN"],
      ["yan", "IN"],
    ]);
    const r = await lib.issueActInvoice(b.id, { byHand: true });
    expect(r).toEqual({
      skipped: "Ben Slap is off and Xena Slap and Yan Slap are standing in, so it isn't clear whose share goes to whom. Set the pay split for this gig.",
    });
    expect(await live(b.id)).toEqual([]);
    const split = form({
      mode: "split",
      [`pct_${people.ann.id}`]: "20",
      [`pct_${people.cat.id}`]: "20",
      [`pct_${people.dan.id}`]: "20",
      [`pct_${people.xena.id}`]: "20",
      [`pct_${people.yan.id}`]: "20",
    });
    // Ben is off this gig, so he can't have a share of it.
    const withBen = form({ mode: "split", [`pct_${people.ben.id}`]: "100" });
    expect(await actions.saveGigPaySplit(b.id, empty, withBen)).toEqual({ error: "Give at least one person a share." });
    expect(await actions.saveGigPaySplit(b.id, empty, split)).toMatchObject({ ok: expect.any(String) });
    await lib.issueActInvoice(b.id, { byHand: true });
    const invoices = await live(b.id);
    expect(invoices).toHaveLength(5);
    expect(invoices.every((i) => i.netMinor === 8_000)).toBe(true);
  });

  it("pays each person on their own in the pay run: one line each, one bank row each, and undoing one leaves the rest", async () => {
    const v = await server.payRunWeek(agencyId, WEEK, { timeZone: tz, business: "Suave Agency" });
    const byName = new Map(v.payees.map((p) => [p.name, p]));
    // Ann: the whole fee (no split yet), a quarter (+3p, or not), 60%, a quarter and a fifth.
    const ann = byName.get("Ann Slap")!;
    expect(ann.invoices).toHaveLength(5);
    const xena = byName.get("Xena Slap")!;
    expect(xena).toMatchObject({ totalMinor: 18_000, owedMinor: 18_000, personId: people.xena.id });
    expect(byName.get("Ben Slap")!.invoices).toHaveLength(2);
    // Everyone's still to pay: one bank row each, into their own account.
    expect(v.bank.rows).toHaveLength(v.payees.length);
    expect(v.bank.rows.some((r) => r.includes(String(xena.bank.accountNumber)))).toBe(true);
    expect(v.progress.totalMinor).toBe(40_000 + 100_003 + 40_000 + 40_000 + 40_000);

    // Pay Xena alone: only hers are paid; nobody else's owed changes, though they're on the same gigs.
    const paid = await lib.payActInvoices(
      agencyId,
      xena.invoices.map((i) => i.id),
    );
    expect(paid).toMatchObject({ count: 2, totalMinor: 18_000 });
    const after = await server.payRunWeek(agencyId, WEEK, { timeZone: tz, business: "Suave Agency" });
    const now = new Map(after.payees.map((p) => [p.name, p]));
    expect(now.get("Xena Slap")).toMatchObject({ paid: true, owedMinor: 0 });
    for (const [name, p] of byName) if (name !== "Xena Slap") expect(now.get(name)!.owedMinor).toBe(p.owedMinor);
    expect(after.bank.rows).toHaveLength(after.payees.length - 1);

    const undone = await lib.unpayActInvoices(
      agencyId,
      xena.invoices.map((i) => i.id),
    );
    expect(undone).toMatchObject({ count: 2, notUndone: [] });
    expect((await server.payRunWeek(agencyId, WEEK, { timeZone: tz, business: "Suave Agency" })).payees.find((p) => p.name === "Xena Slap")).toMatchObject({
      owedMinor: 18_000,
    });
  });

  it("replaces the unpaid invoices when the split changes, and goes back to one invoice when it's taken off", async () => {
    const b = gigs.own;
    const before = await live(b);
    // Ann and Ben 60/40 for this gig: now 50/50.
    await actions.saveGigPaySplit(b, empty, form({ mode: "split", [`pct_${people.ann.id}`]: "50", [`pct_${people.ben.id}`]: "50" }));
    expect(await lib.reconcileActInvoice(before[0].id)).toBe("reissued");
    const after = await live(b);
    expect(after.map((i) => i.netMinor)).toEqual([20_000, 20_000]);
    expect(after.every((i) => i.note.startsWith("Replaces SB-") && i.note.endsWith(": the pay split changed"))).toBe(true);
    for (const old of before) expect(await prisma.actInvoice.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ status: "VOID", liveKey: null });

    // Back to the act's split (25% each), then the act stops splitting: one invoice to the lead again.
    await actions.saveGigPaySplit(b, empty, form({ mode: "act" }));
    await actions.saveActPaySplit(act.id, empty, form({ mode: "one" }));
    expect(await lib.reconcileActInvoice(after[0].id)).toBe("reissued");
    const one = await live(b);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ payeePersonId: people.ann.id, netMinor: 40_000, shareBp: null, liveKey: b });
    // Put the act's split back for the tests after.
    await actions.saveActPaySplit(act.id, empty, form(quarters()));
  });

  it("won't sign off a gig whose split can't be worked out: it's sorted on the booking, or left out", async () => {
    const s = await createTestAgency(prisma, "paysplit-signoff", { agencyName: "Suave Agency", actInvoiceMode: "SIGN_OFF" });
    signOffAgencyId = s.agency.id;
    const duo = await prisma.person.createMany({
      data: [
        { agencyId: signOffAgencyId, firstName: "Del", surname: "Duo", ...details(1) },
        { agencyId: signOffAgencyId, firstName: "Eve", surname: "Duo", ...details(2) },
        { agencyId: signOffAgencyId, firstName: "Fay", surname: "Dep", ...details(3) },
      ],
    });
    expect(duo.count).toBe(3);
    const [del, eve, fay] = await prisma.person.findMany({ where: { agencyId: signOffAgencyId }, orderBy: { firstName: "asc" } });
    const duoAct = await prisma.artist.create({
      data: {
        agencyId: signOffAgencyId,
        name: "The Duo",
        members: { create: [{ personId: del.id }, { personId: eve.id }] },
        payShares: {
          create: [
            { personId: del.id, bp: 6000 },
            { personId: eve.id, bp: 4000 },
          ],
        },
      },
    });
    const b = await gig(4, {}, signOffAgencyId, duoAct.id);
    // Fay stands in with nobody off.
    await prisma.bookingLineup.create({ data: { bookingId: b.id, personId: fay.id, change: "IN" } });
    const by = { id: s.admin.id, name: "Tom" };
    const input = { gigIds: [b.id], played: [b.id], reasons: {} };
    await expect(server.signOffWeek(signOffAgencyId, WEEK, by, input)).rejects.toThrow(
      /The Duo on .*: Fay Dep is standing in but has no share of the pay\. Set the pay split for this gig\. Do that on the booking, or leave the gig out/,
    );
    const week = await server.payRunWeek(signOffAgencyId, WEEK, { timeZone: tz, business: "Suave Agency" });
    expect(week.gigs[0].flags).toContain("Fay Dep is standing in but has no share of the pay. Set the pay split for this gig.");

    const prev = staff.user;
    staff.user = { ...s.user, name: "Tom" };
    try {
      await actions.saveGigPaySplit(b.id, empty, form({ mode: "split", [`pct_${del.id}`]: "50", [`pct_${eve.id}`]: "30", [`pct_${fay.id}`]: "20" }));
    } finally {
      staff.user = prev;
    }
    expect(await server.signOffWeek(signOffAgencyId, WEEK, by, input)).toMatchObject({ played: 1, issued: 3 });
    expect((await live(b.id)).map((i) => [i.payeeName, i.netMinor])).toEqual(
      expect.arrayContaining([
        ["Del Duo", 20_000],
        ["Eve Duo", 12_000],
        ["Fay Dep", 8_000],
      ]),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// Xero: each share is its own bill, from that person
// ---------------------------------------------------------------------------------------------------------

describeDb("a split pay in Xero (database)", () => {
  const API = "https://xero.test/api";
  const KEY = randomBytes(32);
  const TENANT = "11111111-1111-4111-8111-111111111111";
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let agencyId = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    agencyId = (await createTestAgency(prisma, "paysplit-xero")).agency.id;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await removeTestAgency(prisma, agencyId);
  });

  it("sends one bill per share, each from that person as the supplier, for their share", async () => {
    const { parseEnv } = await import("@/server/env");
    const { sealToken } = await import("@/server/token-box");
    const xero = await import("@/lib/act-invoices-xero");
    const lib = await import("@/lib/act-invoices");
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://x/y",
      XERO_CLIENT_ID: "x-client",
      XERO_CLIENT_SECRET: "x-secret",
      XERO_TOKEN_KEY: KEY.toString("base64"),
      XERO_LOGIN_BASE: "https://xero.test/login",
      XERO_IDENTITY_BASE: "https://xero.test/identity",
      XERO_API_BASE: API,
    }).env;
    await prisma.xeroConnection.create({
      data: {
        agencyId,
        tenantId: TENANT,
        tenantName: "Suave Ltd",
        refreshTokenEnc: sealToken("refresh", KEY),
        accessTokenEnc: sealToken("access", KEY),
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
        billStatus: "DRAFT",
      },
    });
    const made: { name: string }[] = [];
    const bills: { supplier: string; amount: number; number: string }[] = [];
    const contacts = new Map<string, string>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        const reply = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
        if (method === "GET" && url.includes("/Contacts")) return reply({ Contacts: [] });
        if (method === "PUT" && url.endsWith("/Contacts")) {
          const name = body.Contacts[0].Name as string;
          made.push({ name });
          const id = `dddddddd-dddd-4ddd-8ddd-${String(made.length).padStart(12, "0")}`;
          contacts.set(id, name);
          return reply({ Contacts: [{ ContactID: id, Name: name }] });
        }
        if (method === "PUT" && url.endsWith("/Invoices")) {
          const inv = body.Invoices[0];
          bills.push({ supplier: contacts.get(inv.Contact.ContactID) ?? "", amount: inv.LineItems[0].UnitAmount, number: inv.InvoiceNumber });
          const id = `bbbbbbbb-bbbb-4bbb-8bbb-${String(bills.length).padStart(12, "0")}`;
          return reply({
            Invoices: [{ InvoiceID: id, InvoiceNumber: inv.InvoiceNumber, Status: inv.Status, Total: inv.LineItems[0].UnitAmount, CurrencyCode: "GBP" }],
          });
        }
        return new Response(JSON.stringify({ Title: "Not found" }), { status: 404 });
      }),
    );

    const [a, b] = await Promise.all(
      ["Gil", "Hal"].map((firstName, n) =>
        prisma.person.create({
          data: {
            agencyId,
            firstName,
            surname: "Pair",
            address: "1 Road",
            bankAccountName: firstName,
            bankSortCode: "12-34-56",
            bankAccountNumber: `8765432${n}`,
            detailsCompletedAt: new Date(),
          },
        }),
      ),
    );
    const pair = await prisma.artist.create({
      data: {
        agencyId,
        name: "The Pair",
        members: { create: [{ personId: a.id }, { personId: b.id }] },
        payShares: {
          create: [
            { personId: a.id, bp: 6000 },
            { personId: b.id, bp: 4000 },
          ],
        },
      },
    });
    const setStart = at("2026-05-04T19:00:00Z");
    const gig = await prisma.booking.create({
      data: {
        agencyId,
        reference: "PSX-1",
        artistId: pair.id,
        status: "CONFIRMED",
        arriveBy: setStart,
        setStart,
        setEnd: new Date(setStart.getTime() + 7_200_000),
        feeMinor: 60_000,
        artistFeeMinor: 50_000,
      },
    });
    await lib.issueActInvoice(gig.id, { byHand: true });
    const invoices = await prisma.actInvoice.findMany({ where: { liveBookingId: gig.id }, orderBy: { seq: "asc" } });
    expect(invoices).toHaveLength(2);
    const r = await xero.pushActInvoicesToXero(
      agencyId,
      invoices.map((i) => i.id),
      { env, sleep: async () => {} },
    );
    expect(r.ok).toBe(true);
    expect(made.map((m) => m.name).sort()).toEqual(["Gil Pair", "Hal Pair"]);
    expect(bills.sort((x, y) => x.supplier.localeCompare(y.supplier))).toEqual([
      { supplier: "Gil Pair", amount: 300, number: invoices.find((i) => i.payeePersonId === a.id)!.number },
      { supplier: "Hal Pair", amount: 200, number: invoices.find((i) => i.payeePersonId === b.id)!.number },
    ]);
  });
});
