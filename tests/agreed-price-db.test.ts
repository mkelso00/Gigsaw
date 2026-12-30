import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestAgency, describeDb, removeTestAgency } from "./helpers/db";

// Keep the agreed price (VAT included) on a wedding, saved for real: it asks first, then sets the prices so the couple
// pay exactly what was agreed, with the acts' fees untouched. Database tests: TEST_DATABASE_URL only.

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

describeDb("keeping a wedding's agreed price (database)", () => {
  let prisma: Db["prisma"];
  let agencyId = "";
  let stamp = "";

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    const t = await createTestAgency(prisma, "agreed", { defaultTimezone: "Europe/London" });
    agencyId = t.agency.id;
    stamp = t.stamp;
    state.user = { ...t.user, role: "ADMIN" };
  });

  afterAll(async () => {
    if (!prisma) return;
    await removeTestAgency(prisma, agencyId);
    await prisma.$disconnect();
  });

  it("asks first, then keeps Tom's £1,610 with the acts' £1,000 untouched", async () => {
    const { keepAgreedPrice } = await import("@/actions/pay-plan");
    const { eventTotals } = await import("@/lib/events");
    const act = await prisma.artist.create({ data: { agencyId, name: `Agreed Band ${stamp}` } });
    const e = await prisma.event.create({ data: { agencyId, name: `Agreed wedding ${stamp}`, type: "WEDDING", date: "2030-08-10", payPlan: "BALANCE_CASH" } });
    const at = new Date("2030-08-10T18:00:00Z");
    const b = await prisma.booking.create({
      data: {
        agencyId,
        eventId: e.id,
        artistId: act.id,
        reference: `AG-${stamp}`,
        status: "CONFIRMED",
        timezone: "Europe/London",
        arriveBy: at,
        setStart: at,
        setEnd: at,
        feeMinor: 160_000,
        dealType: "BUY_SELL",
        artistFeeMinor: 100_000,
        vatPct: 20,
        vatOnShare: true,
        depositMinor: 6_000,
      },
    });
    const ask = await keepAgreedPrice(e.id, undefined, form({ agreedTotal: "1,610" }));
    expect(ask?.confirm?.title).toBe("Keep the price at £1,610.00, VAT included?");
    expect(ask?.confirm?.items).toContain("VAT £101.67, out of our share: we make £508.33 (was £600.00).");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).feeMinor).toBe(160_000);

    const done = await keepAgreedPrice(e.id, undefined, form({ agreedTotal: "1610", confirmed: "yes" }));
    expect(done?.ok).toBe("Done: the couple pay £1,610.00 in all, VAT included. We make £508.33.");
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { payments: true } });
    expect([after.feeMinor, after.artistFeeMinor]).toEqual([150_833, 100_000]);
    expect(eventTotals([after]).total).toBe(161_000);

    // Another business's wedding is never touched.
    const other = await createTestAgency(prisma, "agreed-other");
    try {
      state.user = { ...other.user, role: "ADMIN" };
      expect((await keepAgreedPrice(e.id, undefined, form({ agreedTotal: "1500", confirmed: "yes" })))?.error).toBe("Not found");
    } finally {
      await removeTestAgency(prisma, other.agency.id);
    }
  });
});
