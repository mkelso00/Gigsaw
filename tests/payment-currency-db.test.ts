import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Every payment records its currency (the booking's), a booking's currency can't change once it has
// payments, and a card payment in another currency is kept aside rather than counted against the
// booking. Database tests: TEST_DATABASE_URL only.

const state = vi.hoisted(() => ({ user: null as unknown, sent: [] as { to: string; subject: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/auth", async (orig) => {
  const real = await orig<typeof import("@/lib/auth")>();
  const signedIn = async () => state.user;
  return { ...real, requireUser: signedIn, requireStaff: signedIn, requireAdmin: signedIn };
});
vi.mock("@/lib/messaging", async (orig) => {
  const real = await orig<typeof import("@/lib/messaging")>();
  return { ...real, sendEmail: async (m: { to: string; subject: string }) => (state.sent.push({ to: m.to, subject: m.subject }), "SENT") };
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

describeDb("payment currency (database)", () => {
  let prisma: Db;
  let agencyId = "";
  let artistId = "";
  let venueId = "";
  const accountId = `acct_currency_${Date.now()}`;

  const gig = async (offset: number, currency: string) => {
    const { createBookingWithReference } = await import("@/lib/bookings");
    const { buildSchedule } = await import("@/lib/schedule");
    return createBookingWithReference(agencyId, {
      ...buildSchedule(dayKey(offset), { arrive: "18:30", setStart: "19:00", setEnd: "21:00" }, "Europe/London"),
      artistId,
      venueId,
      status: "CONFIRMED",
      timezone: "Europe/London",
      currency,
      feeMinor: 30000,
      demo: true,
    });
  };

  beforeAll(async () => {
    prisma = (await import("@/lib/db")).prisma;
    const t = await createTestAgency(prisma, "currency", { agencyEmail: "office@currency.invalid" });
    agencyId = t.agency.id;
    state.user = t.user;
    await prisma.agency.update({ where: { id: agencyId }, data: { stripeAccountId: accountId, stripeChargesEnabled: true } });
    artistId = (await prisma.artist.create({ data: { agencyId, name: "Euro Vision", demo: true } })).id;
    venueId = (await prisma.venue.create({ data: { agencyId, name: "Currency Rooms", demo: true, timezone: "Europe/London" } })).id;
  });

  afterAll(async () => {
    await removeTestAgency(prisma, agencyId);
  });

  it("logs a payment in the booking's currency", async () => {
    const { addPayment } = await import("@/actions/bookings");
    const b = await gig(5, "EUR");
    expect((await addPayment(b.id, empty, form({ direction: "IN", kind: "DEPOSIT", amount: "50" })))?.ok).toBe("Payment logged.");
    expect(await prisma.payment.findMany({ where: { bookingId: b.id } })).toEqual([expect.objectContaining({ currency: "EUR", amountMinor: 5000 })]);
  });

  it("won't change a booking's currency once it has payments", async () => {
    const { addPayment, updateBooking } = await import("@/actions/bookings");
    const b = await gig(7, "GBP");
    const edit = (currency: string) =>
      updateBooking(b.id, empty, form({ artistId, venueId, date: dayKey(7), arriveTime: "18:30", setStartTime: "19:00", setEndTime: "21:00", status: "CONFIRMED", fee: "300", currency }));
    // Nothing paid yet: free to change.
    expect(await edit("EUR")).toBeUndefined();
    expect(await edit("GBP")).toBeUndefined();
    await addPayment(b.id, empty, form({ direction: "IN", amount: "100" }));
    expect((await edit("EUR"))?.error).toMatch(/has payments in GBP, so its currency can't change/);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).currency).toBe("GBP");
  });

  it("keeps a card payment in another currency aside instead of counting it", async () => {
    const { ensurePayLink, recordCardPayment } = await import("@/lib/card-payments");
    const b = await gig(9, "GBP");
    const link = await ensurePayLink(agencyId, { bookingId: b.id }, "BALANCE");
    state.sent = [];
    const r = await recordCardPayment(
      {
        id: `cs_currency_${Date.now()}`,
        payment_status: "paid",
        amount_total: 36000,
        currency: "eur",
        payment_intent: `pi_currency_${Date.now()}`,
        customer_details: { email: "payer@currency.invalid" },
        metadata: { gigsaw_link: link.id, gigsaw_kind: "BALANCE" },
      },
      accountId,
    );
    expect(r).toBe("unmatched");
    expect(await prisma.payment.count({ where: { bookingId: b.id } })).toBe(0);
    expect(await prisma.cardPayment.findFirst({ where: { agencyId, currency: "EUR" } })).toMatchObject({ status: "UNMATCHED", problem: expect.stringMatching(/different currency/) });
    expect(state.sent.map((m) => m.subject)).toEqual(["Card payment to sort out: €360.00"]);
  });

  it("records a card payment in the booking's currency as before, with the currency on each payment", async () => {
    const { ensurePayLink, recordCardPayment } = await import("@/lib/card-payments");
    const b = await gig(11, "GBP");
    const link = await ensurePayLink(agencyId, { bookingId: b.id }, "BALANCE");
    const r = await recordCardPayment(
      {
        id: `cs_currency_ok_${Date.now()}`,
        payment_status: "paid",
        amount_total: 10000,
        currency: "gbp",
        payment_intent: `pi_currency_ok_${Date.now()}`,
        metadata: { gigsaw_link: link.id, gigsaw_kind: "BALANCE" },
      },
      accountId,
    );
    expect(r).toBe("recorded");
    expect(await prisma.payment.findMany({ where: { bookingId: b.id } })).toEqual([expect.objectContaining({ currency: "GBP", amountMinor: 10000 })]);
  });
});
