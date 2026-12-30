import { describe, expect, it } from "vitest";
import { planAgreedPrice, type AgreedGig } from "@/lib/agreed-price";

// Keep the agreed price (VAT included): the couple pay exactly what they were promised, the acts' fees stay, and the
// VAT comes out of the business's share. Tom's example: £1,600 price, acts £1,000, the couple promised £1,610.
const gig = (o: Partial<AgreedGig> = {}): AgreedGig => ({
  id: "a",
  status: "CONFIRMED",
  feeMinor: 160_000,
  dealType: "BUY_SELL",
  artistFeeMinor: 100_000,
  commissionPct: 0,
  bookingFeeMinor: 0,
  vatPct: 20,
  vatOnShare: true,
  ...o,
});
const ok = (r: ReturnType<typeof planAgreedPrice>) => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("keeping the agreed price", () => {
  it("sets the price so the total with VAT is exactly what was agreed, with the VAT out of our share", () => {
    const p = ok(planAgreedPrice([gig()], 161_000));
    expect(p.beforeMinor).toBe(172_000);
    expect(p.totalMinor).toBe(161_000);
    expect(p.actsMinor).toBe(100_000);
    // £610 is ours including VAT: £508.33 share + £101.67 VAT.
    expect([p.gigs[0].feeMinor, p.shareMinor, p.vatMinor]).toEqual([150_833, 50_833, 10_167]);
  });

  it("works with VAT on the whole price too, and with a booking fee", () => {
    const p = ok(planAgreedPrice([gig({ vatOnShare: false, bookingFeeMinor: 5_000 })], 200_000));
    expect(p.totalMinor).toBe(200_000);
    expect(p.actsMinor).toBe(100_000);
    expect(p.vatMinor).toBe(33_333);
  });

  it("shares it across several acts like their shares are now, to the penny, leaving cancelled gigs alone", () => {
    const gigs = [gig(), gig({ id: "b", feeMinor: 50_000, artistFeeMinor: 30_000 }), gig({ id: "c", status: "CANCELLED" })];
    const p = ok(planAgreedPrice(gigs, 210_001));
    expect(p.gigs.map((g) => g.id)).toEqual(["a", "b"]);
    expect(Math.abs(p.totalMinor - 210_001)).toBeLessThanOrEqual(1);
    expect(p.actsMinor).toBe(130_000);
    expect(p.gigs[0].feeMinor - 100_000).toBeGreaterThan(p.gigs[1].feeMinor - 30_000);
  });

  it("refuses less than the acts are paid, and gigs whose act is paid by commission", () => {
    expect(planAgreedPrice([gig()], 99_999)).toMatchObject({ error: expect.stringMatching(/less than the acts are paid/) });
    expect(planAgreedPrice([gig({ dealType: "STANDARD", commissionPct: 20 })], 150_000)).toMatchObject({ error: expect.stringMatching(/set fee/) });
    expect(planAgreedPrice([gig()], 0)).toMatchObject({ error: expect.stringMatching(/total the couple agreed/) });
  });
});
